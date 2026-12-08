// Backtest: alte Trump-Posts mit genau derselben Logik wie die Cloud bewerten und mit den Kursen danach vergleichen.
// Laeuft auf dem PC: npm run backtest -- <befehl>   (Befehle siehe hilfe() unten)
import { DatabaseSync } from "node:sqlite";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { Analyse, Vorpruefung } from "../src/claude";
import { analyseParams, istBildFehler, parseAnalyse, parseVorpruefung, usageOf, vorpruefungParams } from "../src/claude";
import { kostenEur } from "../src/costs";
import { istKandidat } from "../src/pipeline";
import { parseTruthFeed, type Item } from "../src/sources";
import {
  type Chart, type Post, type Zeile, bewerte, chartAusYahoo, HORIZONTE, kennzahl, kontextFuer, kostenSchaetzung, strategie,
  wochenFenster, zeilenAus,
} from "./logic";

export const OBERGRENZE_EUR = 8; // von Paul freigegeben: einmalig 6 bis 8 Euro
const USD_ZU_EUR = 0.86;
const MODELLE = { haiku: "claude-haiku-5-5", sonnet: "claude-sonnet-5-5", effort: "medium" };
const REGELN = { minScore: 60, minKonfidenz: 0.5, sonnetAbScore: 40, schwelle: 2 };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

type Stufe = "haiku" | "sonnet";
export interface Umgebung {
  db: DatabaseSync;
  client: any; // Anthropic-Client (im Test ein Nachbau)
  fetcher: (url: string, init?: RequestInit) => Promise<Response>;
  log: (s: string) => void;
  warte: (ms: number) => Promise<void>;
  ordner: string;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS posts(id INTEGER PRIMARY KEY, external_id TEXT UNIQUE, published_at TEXT, kind TEXT, text TEXT, url TEXT, image_urls TEXT);
CREATE INDEX IF NOT EXISTS idx_posts_zeit ON posts(published_at);
CREATE TABLE IF NOT EXISTS laeufe(id TEXT PRIMARY KEY, stufe TEXT, erstellt TEXT, status TEXT, anzahl INTEGER);
CREATE TABLE IF NOT EXISTS ergebnisse(post_id INTEGER, stufe TEXT, ok INTEGER, ohne_bilder INTEGER, json TEXT, fehler TEXT,
  model TEXT, cost_eur REAL, PRIMARY KEY(post_id, stufe));
CREATE TABLE IF NOT EXISTS kurse(symbol TEXT PRIMARY KEY, abgerufen TEXT, json TEXT);`;

export function oeffneDb(pfad: string): DatabaseSync {
  const db = new DatabaseSync(pfad);
  db.exec(SCHEMA);
  return db;
}

export class Backtest {
  constructor(private u: Umgebung) {}

  private get db() { return this.u.db; }
  private posts(): Post[] { return this.db.prepare("SELECT * FROM posts ORDER BY published_at, id").all() as unknown as Post[]; }
  private ausgegeben(): number { return Number((this.db.prepare("SELECT COALESCE(SUM(cost_eur),0) s FROM ergebnisse").get() as any).s); }

  // ---------- 1. Posts laden ----------
  async laden(von: string, bis: string): Promise<number> {
    const ins = this.db.prepare("INSERT OR IGNORE INTO posts(external_id,published_at,kind,text,url,image_urls) VALUES(?,?,?,?,?,?)");
    let neu = 0;
    const hole = async (a: string, b: string): Promise<Item[]> => {
      const url = `https://www.trumpstruth.org/feed?start_date=${a}&end_date=${b}&limit=500`;
      const r = await this.u.fetcher(url, { headers: { "User-Agent": "Glaskugel-Backtest/1.0 (private research)" } });
      if (!r.ok) throw new Error(`trumpstruth.org: HTTP ${r.status} fuer ${a} bis ${b}`);
      return parseTruthFeed(await r.text());
    };
    for (const [a, b] of wochenFenster(von, bis)) {
      let items = await hole(a, b);
      if (items.length >= 500) { // Woche zu voll: tageweise nachladen
        items = [];
        for (const [t] of wochenFenster(a, b).flatMap(([x, y]) => tageZwischen(x, y).map((d) => [d, d] as [string, string]))) {
          items.push(...(await hole(t, t)));
          await this.u.warte(500);
        }
      }
      for (const it of items) {
        const r = ins.run(it.externalId, it.publishedAt, it.kind, it.text, it.url, JSON.stringify(it.imageUrls));
        neu += Number(r.changes);
      }
      this.u.log(`${a} bis ${b}: ${items.length} Posts`);
      await this.u.warte(500);
    }
    this.u.log(`Neu gespeichert: ${neu}, insgesamt ${this.posts().length}`);
    return neu;
  }

  // ---------- 2./3. Claude im Batch (halber Preis) ----------
  private offen(stufe: Stufe): { post: Post; index: number; ohneBilder: boolean }[] {
    const alle = this.posts();
    const erg = new Map((this.db.prepare("SELECT post_id, stufe, ok, ohne_bilder, json, fehler FROM ergebnisse").all() as any[])
      .map((r) => [`${r.post_id}:${r.stufe}`, r]));
    const out: { post: Post; index: number; ohneBilder: boolean }[] = [];
    alle.forEach((post, index) => {
      const eigen = erg.get(`${post.id}:${stufe}`);
      if (eigen?.ok) return;
      const ohneBilder = Boolean(eigen && !eigen.ok && eigen.fehler === "bild");
      if (eigen && !eigen.ok && eigen.fehler !== "bild" && eigen.fehler !== "server") return; // dauerhaft fehlgeschlagen
      if (stufe === "sonnet") {
        const h = erg.get(`${post.id}:haiku`);
        if (!h?.ok) return;
        const v = h.json ? (JSON.parse(h.json) as Vorpruefung | null) : null;
        if (v && (!v.marktrelevant || !istKandidat(v, REGELN.sonnetAbScore))) return;
        out.push({ post, index, ohneBilder: ohneBilder || Boolean(h.ohne_bilder) });
        return;
      }
      out.push({ post, index, ohneBilder });
    });
    return out;
  }

  schaetzung(): { haiku: number; sonnetGeschaetzt: number; eur: number; ausgegeben: number } {
    const haiku = this.offen("haiku").length;
    const bekannt = this.offen("sonnet").length;
    const sonnetGeschaetzt = bekannt + Math.round(haiku * 0.1); // Annahme: etwa 10 % der Posts sind Kandidaten
    return { haiku, sonnetGeschaetzt, eur: Math.round(kostenSchaetzung(haiku, sonnetGeschaetzt) * 100) / 100, ausgegeben: Math.round(this.ausgegeben() * 100) / 100 };
  }

  async stufe(stufe: Stufe, ja: boolean, maxWartenMin = 90): Promise<"fertig" | "nicht_bestaetigt" | "zu_teuer" | "wartet"> {
    if (this.offeneLaeufe().length) {
      if (!ja) { this.u.log('Es laufen noch Batches. Bitte "weiter" ausfuehren.'); return "wartet"; }
      return this.weiter(maxWartenMin);
    }
    const offen = this.offen(stufe);
    if (!offen.length) { this.u.log(`${stufe}: nichts offen`); return "fertig"; }
    const est = stufe === "haiku" ? kostenSchaetzung(offen.length, 0) : kostenSchaetzung(0, offen.length);
    const bisher = this.ausgegeben();
    this.u.log(`${stufe}: ${offen.length} Anfragen, geschaetzt ${est.toFixed(2)} EUR (bisher ausgegeben ${bisher.toFixed(2)} EUR, Obergrenze ${OBERGRENZE_EUR} EUR)`);
    if (bisher + est > OBERGRENZE_EUR) { this.u.log("Abbruch: das wuerde die Obergrenze ueberschreiten."); return "zu_teuer"; }
    if (!ja) { this.u.log("Nichts gesendet. Zum Starten denselben Befehl mit --ja ausfuehren."); return "nicht_bestaetigt"; }
    const alle = this.posts();
    const requests = offen.map(({ post, index, ohneBilder }) => {
      const item = postZuItem(post);
      const ctx = kontextFuer(alle, index);
      const params = stufe === "haiku" ? vorpruefungParams(MODELLE.haiku, item, ctx, ohneBilder)
        : analyseParams(MODELLE.sonnet, MODELLE.effort, item, ctx, ohneBilder, false);
      return { custom_id: `${stufe}-${post.id}${ohneBilder ? "-ob" : ""}`, params };
    });
    for (let i = 0; i < requests.length; i += 5000) {
      const teil = requests.slice(i, i + 5000);
      const b = await this.u.client.messages.batches.create({ requests: teil });
      this.db.prepare("INSERT INTO laeufe(id,stufe,erstellt,status,anzahl) VALUES(?,?,?,?,?)")
        .run(b.id, stufe, new Date().toISOString(), "laeuft", teil.length);
      this.u.log(`Batch gestartet: ${teil.length} Anfragen`);
    }
    return this.weiter(maxWartenMin);
  }

  private offeneLaeufe(): { id: string; stufe: Stufe }[] {
    return this.db.prepare("SELECT id, stufe FROM laeufe WHERE status='laeuft'").all() as any;
  }

  /** Auf laufende Batches warten und Ergebnisse speichern. */
  async weiter(maxWartenMin = 90): Promise<"fertig" | "wartet"> {
    const start = Date.now();
    for (const l of this.offeneLaeufe()) {
      for (;;) {
        const b = await this.u.client.messages.batches.retrieve(l.id);
        if (b.processing_status === "ended") break;
        if (Date.now() - start > maxWartenMin * 60_000) {
          this.u.log(`Batch laeuft noch (${b.request_counts?.processing ?? "?"} offen). Spaeter "weiter" ausfuehren.`);
          return "wartet";
        }
        this.u.log(`Batch laeuft: ${b.request_counts?.succeeded ?? 0} fertig, ${b.request_counts?.processing ?? "?"} offen`);
        await this.u.warte(60_000);
      }
      await this.speichere(l.id, l.stufe);
      this.db.prepare("UPDATE laeufe SET status='fertig' WHERE id=?").run(l.id);
    }
    return "fertig";
  }

  private async speichere(batchId: string, stufe: Stufe): Promise<void> {
    const up = this.db.prepare("INSERT INTO ergebnisse(post_id,stufe,ok,ohne_bilder,json,fehler,model,cost_eur) VALUES(?,?,?,?,?,?,?,?)"
      + " ON CONFLICT(post_id,stufe) DO UPDATE SET ok=excluded.ok, ohne_bilder=excluded.ohne_bilder, json=excluded.json,"
      + " fehler=excluded.fehler, model=excluded.model, cost_eur=COALESCE(ergebnisse.cost_eur,0)+excluded.cost_eur");
    let ok = 0, fehler = 0;
    for await (const r of await this.u.client.messages.batches.results(batchId)) {
      const [, id, ob] = String(r.custom_id).split("-");
      const ohne = ob === "ob" ? 1 : 0;
      if (r.result.type === "succeeded") {
        const msg = r.result.message;
        const eur = kostenEur(usageOf(msg), USD_ZU_EUR) / 2; // Batch: halber Preis
        try {
          const res = stufe === "haiku" ? parseVorpruefung(msg) : parseAnalyse(msg);
          up.run(Number(id), stufe, 1, ohne, JSON.stringify(res), null, msg.model, eur);
          ok++;
        } catch (e) {
          up.run(Number(id), stufe, 0, ohne, null, `ungueltig: ${(e as Error).message}`, msg.model, eur);
          fehler++;
        }
      } else {
        const err = r.result.error?.error ?? r.result.error;
        const art = r.result.type === "errored" && istBildFehler({ status: err?.type === "invalid_request_error" ? 400 : 500, message: err?.message })
          ? (ohne ? "dauerhaft" : "bild") : r.result.type === "errored" && err?.type === "invalid_request_error" ? "dauerhaft" : "server";
        up.run(Number(id), stufe, 0, ohne, null, art, null, 0);
        fehler++;
      }
    }
    this.u.log(`${stufe}: ${ok} Ergebnisse gespeichert, ${fehler} Fehler (Bild- und Serverfehler werden beim naechsten Aufruf wiederholt)`);
  }

  // ---------- 4. Kurse ----------
  async kurse(): Promise<number> {
    const symbole = new Set<string>(["^GSPC"]);
    for (const r of this.db.prepare("SELECT json FROM ergebnisse WHERE ok=1 AND json IS NOT NULL").all() as any[]) {
      const a = JSON.parse(r.json) as Analyse | null;
      for (const i of a?.instrumente ?? []) symbole.add(i.yahoo_symbol);
    }
    const vorhanden = new Set((this.db.prepare("SELECT symbol FROM kurse").all() as any[]).map((r) => r.symbol));
    const ins = this.db.prepare("INSERT OR REPLACE INTO kurse(symbol,abgerufen,json) VALUES(?,?,?)");
    let n = 0;
    for (const s of symbole) {
      if (vorhanden.has(s)) continue;
      const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(s)}?interval=1h&range=2y&includePrePost=true`;
      let chart: Chart | null = null;
      try {
        const r = await this.u.fetcher(url, { headers: { "User-Agent": UA } });
        chart = r.ok ? chartAusYahoo(await r.json()) : null;
      } catch { chart = null; }
      ins.run(s, new Date().toISOString(), chart ? JSON.stringify(chart) : null);
      n++;
      this.u.log(`Kurse ${s}: ${chart ? `${chart.t.length} Stunden` : "nicht verfuegbar"}`);
      await this.u.warte(400);
    }
    return n;
  }

  // ---------- 5. Auswertung ----------
  auswertung(): { md: string; json: any } {
    const charts = new Map<string, Chart | null>((this.db.prepare("SELECT symbol, json FROM kurse").all() as any[])
      .map((r) => [r.symbol, r.json ? JSON.parse(r.json) : null]));
    const posts = new Map(this.posts().map((p) => [p.id, p]));
    const erg = this.db.prepare("SELECT post_id, stufe, json FROM ergebnisse WHERE ok=1").all() as any[];
    const sp = charts.get("^GSPC") ?? null;
    const zeilen: Zeile[] = [];
    let relevant = 0, kandidaten = 0, abgelehnt = 0;
    for (const r of erg) {
      const post = posts.get(r.post_id);
      if (!post) continue;
      const a = r.json ? JSON.parse(r.json) as Analyse | Vorpruefung | null : null;
      if (!a) { abgelehnt++; continue; }
      if (r.stufe === "haiku" && (a as Vorpruefung).marktrelevant) {
        relevant++;
        if (istKandidat(a as Vorpruefung, REGELN.sonnetAbScore)) kandidaten++;
      }
      zeilen.push(...zeilenAus(post.id, r.stufe, a, (sym, richtung, horizont) => {
        const ch = charts.get(sym);
        if (!ch) return null;
        const b = bewerte(ch, post.published_at, richtung, horizont);
        const bench: Record<number, number | null> = {};
        if (sp) { const bb = bewerte(sp, post.published_at, richtung, horizont); for (const h of HORIZONTE) bench[h] = bb.renditen[h] ?? null; }
        return { b, bench };
      }, REGELN.schwelle));
    }
    const istSignal = (z: Zeile) => z.score >= REGELN.minScore && z.konfidenz >= REGELN.minKonfidenz;
    const sonnet = zeilen.filter((z) => z.quelle === "sonnet");
    const signale = sonnet.filter(istSignal);
    const haikuSignale = zeilen.filter((z) => z.quelle === "haiku" && istSignal(z));
    const gruppen: Record<string, Zeile[]> = {
      "Signale (Sonnet, Score ab 60)": signale,
      "davon Score ab 75": signale.filter((z) => z.score >= 75),
      "davon nicht eingepreist": signale.filter((z) => !z.eingepreist),
      "Alle von Sonnet genannten Werte (jeder Score)": sonnet,
      "Nur Haiku, Score ab 60 (zum Vergleich)": haikuSignale,
    };
    for (const art of ["umgesetzte_massnahme", "ankuendigung_mit_termin", "drohung", "meinung"])
      gruppen[`Signale, Art: ${art}`] = signale.filter((z) => z.art === art);
    const tabelle = Object.entries(gruppen).map(([name, zs]) => ({ name, ...Object.fromEntries(HORIZONTE.map((h) => [h, kennzahl(zs, h)])) }));
    const strat = strategie(signale);
    const json = {
      erstellt: new Date().toISOString(), posts: posts.size, marktrelevant: relevant, sonnetKandidaten: kandidaten, abgelehnt,
      kostenEur: Math.round(this.ausgegeben() * 100) / 100, signale: signale.length, tabelle, strategie: strat,
      regeln: REGELN, zeitraum: [this.posts()[0]?.published_at, this.posts().at(-1)?.published_at],
    };
    return { md: berichtMarkdown(json), json };
  }
}

function tageZwischen(a: string, b: string): string[] {
  const out: string[] = [];
  for (let t = Date.parse(`${a}T00:00:00Z`); t <= Date.parse(`${b}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10));
  return out;
}

function postZuItem(p: Post): Item {
  return { source: "truthsocial", externalId: p.external_id, publishedAt: p.published_at, text: p.text, url: p.url,
    kind: p.kind as Item["kind"], imageUrls: JSON.parse(p.image_urls || "[]") };
}

const pct = (x: number | null, nach = 1) => (x === null ? "–" : `${x >= 0 ? "+" : ""}${x.toFixed(nach).replace(".", ",")} %`);
const quote = (x: number | null) => (x === null ? "–" : `${Math.round(x * 100)} %`);

export function berichtMarkdown(j: any): string {
  const zeilen = [
    "# Backtest Trumps Glaskugel", "",
    `Zeitraum: ${String(j.zeitraum[0] ?? "").slice(0, 10)} bis ${String(j.zeitraum[1] ?? "").slice(0, 10)} (nur Truth Social, nach dem Wissensstand der Modelle)`,
    `Posts: ${j.posts} · marktrelevant laut Haiku: ${j.marktrelevant} · an Sonnet weitergegeben: ${j.sonnetKandidaten} · Signale: ${j.signale}`,
    `Claude-Kosten: ${String(j.kostenEur).replace(".", ",")} €`, "",
    "Trefferquote = Anteil, bei dem sich der Kurs in die vorhergesagte Richtung bewegt hat. Einstieg zum Schlusskurs der Stunde,",
    "in der das Signal angekommen wäre. In Klammern der 95-%-Bereich: Liegt 50 % darin, ist das Ergebnis nicht von Zufall zu unterscheiden.", "",
    "| Gruppe | Anzahl | nach 1 Std. | nach 1 Tag | nach 5 Tagen | Ø Rendite 1 Tag | Ø besser als S&P 500 (1 Tag) |",
    "|---|---|---|---|---|---|---|",
  ];
  for (const t of j.tabelle) {
    const f = (h: number) => (t[h].n ? `${quote(t[h].trefferquote)} (${quote(t[h].bereich[0])}–${quote(t[h].bereich[1])})` : "–");
    zeilen.push(`| ${t.name} | ${t[24].n} | ${f(1)} | ${f(24)} | ${f(120)} | ${pct(t[24].mittel, 2)} | ${pct(t[24].ueberSp500, 2)} |`);
  }
  const s = j.strategie;
  zeilen.push("", "## Strategie zum Ausprobieren (nur Käufe)",
    `Je Signal „steigt“ 1.000 € gekauft, Stop −4 %, Ziel +8 %, sonst Verkauf nach der vorhergesagten Haltedauer.`,
    `Abzüglich 5 € Gebühr pro Order und 0,1 % Spread: ${s.trades} Trades, Ergebnis ${String(s.gewinnEur).replace(".", ",")} €`
      + ` (${s.proTradeEur === null ? "–" : String(s.proTradeEur).replace(".", ",")} € pro Trade, ${s.stops}× Stop, ${s.ziele}× Ziel).`,
    "", "Hinweis: Vergangene Ergebnisse sind keine Garantie. Wenige Signale bedeuten große Unsicherheit.");
  return zeilen.join("\n");
}

// ---------- Kommandozeile ----------
function hilfe(): string {
  return `Befehle (im Ordner cloud ausfuehren):
  npm run backtest -- laden --von 2026-07-01 --bis 2026-12-01   Posts von trumpstruth.org laden
  npm run backtest -- status                                     Stand und Kostenschaetzung
  npm run backtest -- haiku [--ja]                               Haiku-Vorpruefung im Batch (ohne --ja nur Schaetzung)
  npm run backtest -- sonnet [--ja]                              Sonnet fuer Kandidaten im Batch
  npm run backtest -- weiter                                     auf laufende Batches warten
  npm run backtest -- kurse                                      Kurse von Yahoo laden
  npm run backtest -- auswertung                                 Bericht schreiben (.backtest/bericht.md)`;
}

function leseSchluessel(): string {
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY;
  const pfad = resolve(process.cwd(), "..", ".env");
  if (!existsSync(pfad)) throw new Error("Keine .env im Ordner ueber cloud gefunden");
  for (const z of readFileSync(pfad, "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
    const m = z.match(/^\s*ANTHROPIC_API_KEY\s*=\s*(.*?)\s*$/);
    if (m) return m[1].replace(/^(['"])(.*)\1$/, "$2");
  }
  throw new Error("ANTHROPIC_API_KEY fehlt in .env");
}

async function main(args: string[]): Promise<void> {
  const befehl = args[0];
  const opt = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
  const ordner = resolve(process.cwd(), ".backtest");
  mkdirSync(ordner, { recursive: true });
  const db = oeffneDb(resolve(ordner, "backtest.sqlite"));
  const brauchtClaude = befehl === "weiter" || (["haiku", "sonnet"].includes(befehl) && args.includes("--ja"));
  const client = brauchtClaude
    ? new (await import("@anthropic-ai/sdk")).default({ apiKey: leseSchluessel(), maxRetries: 3 })
    : null;
  const bt = new Backtest({ db, client, fetcher: (u, i) => fetch(u, i), log: (s) => console.log(s),
    warte: (ms) => new Promise((r) => setTimeout(r, ms)), ordner });
  switch (befehl) {
    case "laden": await bt.laden(opt("von") ?? "2026-07-01", opt("bis") ?? new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)); break;
    case "status": console.log(JSON.stringify(bt.schaetzung(), null, 1)); break;
    case "haiku": case "sonnet": console.log(await bt.stufe(befehl, args.includes("--ja"))); break;
    case "weiter": console.log(await bt.weiter()); break;
    case "kurse": await bt.kurse(); break;
    case "auswertung": {
      const { md, json } = bt.auswertung();
      writeFileSync(resolve(ordner, "bericht.md"), md, "utf8");
      writeFileSync(resolve(ordner, "bericht.json"), JSON.stringify(json, null, 1), "utf8");
      console.log(md);
      break;
    }
    default: console.log(hilfe());
  }
}

if (process.argv[1]?.endsWith("run.mjs")) main(process.argv.slice(2)).catch((e) => { console.error(`Fehler: ${e.message}`); process.exit(1); });
