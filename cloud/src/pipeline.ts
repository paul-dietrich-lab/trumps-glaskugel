// Ein Lauf (alle 2 Minuten): Quellen holen -> neue Eintraege analysieren -> Signale per Telegram.
import type { Analyse, Usage, Vorpruefung } from "./claude";
import { kostenEur } from "./costs";
import * as db from "./db";
import { neuePosition, pruefe, type Verlauf } from "./depot";
import { ersterKursAb, type Quote } from "./market";
import { eingepreist, renditeInRichtung, score, vorschlag } from "./score";
import { brauchtBildkopie, type Item } from "./sources";
import { formatSignal, type Meldung, type Sender, type Zeile, deNum, dePct, warntEingepreist } from "./telegram";
import { berlin, berlinDay, berlinOffset, marketStatus } from "./time";

export interface Cfg {
  tageslimitEur: number; usdZuEur: number; minScore: number; minKonfidenz: number; schwelleProzent: number;
  stopProzent: number; zielFaktor: number; maxProLauf: number; nachbewertungStunden: number[]; tagesbilanz: boolean;
  sonnetAbScore: number; // Sonnet nur, wenn Haikus Einschaetzung mindestens diesen Score erreichen koennte
  beobachten: boolean; // true: Telegram meldet nur Beobachtungen ohne Kaufvorschlag (Papier-Trading)
  infoMeldungen: boolean; // true: auch marktrelevante Posts unter der Meldeschwelle kurz per Telegram (📰 Info)
}

export interface Deps {
  db: D1Database;
  claude: {
    vorpruefung(item: Item, context: string): Promise<{ result: Vorpruefung | null; usage: Usage }>;
    analyse(item: Item, context: string): Promise<{ result: Analyse | null; usage: Usage }>;
  };
  quotes: {
    quote(symbol: string, postTime: Date, now?: Date): Promise<Quote>;
    verlauf(symbol: string, seit: Date, now?: Date): Promise<Verlauf | null>;
  };
  telegram: Sender;
  sources: Record<Item["source"], () => Promise<Item[]>>;
  cfg: Cfg;
  clock?: () => Date;
}

// Hoechstalter beim ersten Sehen: aeltere Eintraege werden nur gespeichert (kein Signal auf alte Nachrichten).
const MAX_ALTER_STD: Record<Item["source"], number> = { truthsocial: 6, whitehouse: 48, federal_register: 240 };
// Externe Abrufe pro Lauf: Cloudflare Free erlaubt 50, wir bleiben darunter.
const BUDGET = 44;
const PRO_EINTRAG = 9; // Vorpruefung + Analyse + bis zu 6 Kurse + Telegram

/** So lange wartet eine Nachbewertung auf den ersten Kurs (Wochenende, Feiertage). */
const NACHBEWERTUNG_WARTEN_STD = 120;

/** So lange wartet ein Post mit wenig Text auf die Archivkopie seines Bildes, danach geht es ohne Bild weiter. */
const BILD_WARTEN_MIN = 10;

/** Euro mit Vorzeichen, z. B. "+12,30 €" oder "−8,00 €". */
export function deEuro(x: number): string {
  const v = Math.round(x * 100) / 100;
  return `${v > 0 ? "+" : v < 0 ? "−" : "±"}${deNum(Math.abs(v), 2)} €`;
}

export function quellenFuerMinute(minute: number): Item["source"][] {
  const q: Item["source"][] = ["truthsocial"];
  if (minute % 10 === 0) q.push("whitehouse");
  if (minute % 10 === 4) q.push("federal_register");
  return q;
}

/** Lohnt sich die teurere Sonnet-Analyse? Haikus bester moeglicher Score ohne Marktdaten und Trefferquote. */
export function istKandidat(v: Vorpruefung, abScore: number): boolean {
  if (!v.instrumente.length) return v.art === "umgesetzte_massnahme" || v.art === "ankuendigung_mit_termin";
  return Math.max(...v.instrumente.map((i) => score(i.konfidenz, v.art, v.neu, false, null))) >= abScore;
}

export class Lauf {
  budget = BUDGET;
  log: string[] = [];
  constructor(private d: Deps, private start: Date) {}

  private now(): Date { return this.d.clock ? this.d.clock() : new Date(); }

  private async send(text: string): Promise<boolean> {
    this.budget--;
    return this.d.telegram.send(text);
  }

  async run(): Promise<string[]> {
    const { db: DB } = this.d;
    await db.releaseStale(DB, this.start);
    const ersterLauf = !(await db.getState(DB, "init"));
    const ok = await this.sammeln(ersterLauf ? ["truthsocial", "whitehouse", "federal_register"] : quellenFuerMinute(this.start.getUTCMinutes()), ersterLauf);
    if (ersterLauf) {
      if (!ok.includes("truthsocial")) return this.log; // Start erst, wenn Truth Social einmal erreichbar war
      await db.setState(DB, "init", db.iso(this.start));
      await this.send("☁️ <b>Glaskugel läuft jetzt in der Cloud.</b>\nIch prüfe alle 2 Minuten neue Trump-Posts und schicke dir hier "
        + "Signale, auch wenn dein PC aus ist. Ältere Posts von vorher habe ich nur gespeichert.");
    }
    for (let i = 0; i < this.d.cfg.maxProLauf && this.budget >= PRO_EINTRAG; i++) {
      const row = await db.claimNext(DB, this.now());
      if (!row) break;
      const ergebnis = await this.verarbeite(row);
      this.log.push(`Eintrag ${row.id}: ${ergebnis}`);
      if (ergebnis.startsWith("fehler")) break; // nicht im selben Lauf erneut versuchen (Stoerung abwarten)
    }
    if (this.start.getUTCMinutes() % 30 === 6) await this.nachbewertung();
    if (this.start.getUTCMinutes() % 10 === 8) await this.depotPruefen();
    await this.tagesbilanz();
    await db.setState(DB, "letzter_lauf", db.iso(this.start));
    return this.log;
  }

  async sammeln(quellen: Item["source"][], ersterLauf: boolean): Promise<Item["source"][]> {
    const DB = this.d.db;
    const neu: { item: Item; status: string }[] = [];
    const erreichbar: Item["source"][] = [];
    let truth: Item[] = [];
    for (const q of quellen) {
      this.budget--;
      try {
        const items = await this.d.sources[q]();
        if (q === "truthsocial") truth = items;
        erreichbar.push(q);
        await db.setState(DB, `ok_${q}`, db.iso(this.start));
        for (const item of await db.filterNew(DB, items)) {
          const alterStd = (this.start.getTime() - new Date(item.publishedAt).getTime()) / 3600_000;
          const status = ersterLauf ? "uebersprungen" : alterStd > MAX_ALTER_STD[q] ? "alt"
            : brauchtBildkopie(item) ? "wartet_bild" : "neu";
          neu.push({ item, status });
        }
      } catch (e) {
        this.log.push(`Quelle ${q} nicht erreichbar: ${(e as Error).message}`);
        if (!ersterLauf) await this.quellenWarnung(q);
      }
    }
    await db.bilderNachtragen(DB, truth, new Date(this.start.getTime() - BILD_WARTEN_MIN * 60_000));
    await db.insertItems(DB, neu, this.start);
    if (neu.length) this.log.push(`${neu.length} neue Eintraege`);
    return erreichbar;
  }

  /** Einmal pro Tag warnen, wenn eine Quelle seit ueber 3 Stunden nicht erreichbar ist. */
  private async quellenWarnung(q: Item["source"]): Promise<void> {
    const DB = this.d.db;
    const basis = (await db.getState(DB, `ok_${q}`)) ?? (await db.getState(DB, "init"));
    if (!basis || this.start.getTime() - new Date(basis).getTime() < 3 * 3600_000) return;
    const key = `warnung_${q}_${berlinDay(this.start)}`;
    if (await db.getState(DB, key)) return;
    await db.setState(DB, key, "1");
    const name = { truthsocial: "Truth Social (trumpstruth.org)", whitehouse: "Weißes Haus", federal_register: "Federal Register" }[q];
    await this.send(`⚠️ Quelle <b>${name}</b> ist seit über 3 Stunden nicht erreichbar. Ich versuche es weiter.`);
  }

  private async kosten(purpose: string, u: Usage): Promise<void> {
    const t = this.now();
    await db.recordCost(this.d.db, t, berlinDay(t), purpose, u, kostenEur(u, this.d.cfg.usdZuEur));
  }

  private async limitErreicht(): Promise<boolean> {
    const t = this.now();
    const ausgegeben = await db.costForDay(this.d.db, berlinDay(t));
    if (ausgegeben < this.d.cfg.tageslimitEur) return false;
    const key = `limit_hinweis_${berlinDay(t)}`;
    if (!(await db.getState(this.d.db, key))) {
      await db.setState(this.d.db, key, "1");
      await this.send(`⏸️ Tageslimit für Claude erreicht (${deNum(ausgegeben)} € von ${deNum(this.d.cfg.tageslimitEur)} €). `
        + "Weitere Posts von heute werden gespeichert, aber nicht mehr analysiert. Morgen geht es normal weiter.");
    }
    return true;
  }

  async verarbeite(row: db.ItemRow): Promise<string> {
    const DB = this.d.db;
    try {
      return await this.analysiere(row);
    } catch (e) {
      const status = row.tries >= 3 ? "fehler" : "neu"; // bei Netz- oder API-Stoerung im naechsten Lauf erneut
      await db.setStatus(DB, row.id, status);
      console.log(`Analyse fehlgeschlagen (Eintrag ${row.id}): ${(e as Error).name}: ${(e as Error).message}`);
      return `fehler -> ${status}`;
    }
  }

  private async analysiere(row: db.ItemRow): Promise<string> {
    const DB = this.d.db;
    const { cfg } = this.d;
    const item = db.toItem(row);
    if (await this.limitErreicht()) { await db.setStatus(DB, row.id, "limit"); return "limit"; }

    const kontext = await db.recentContext(DB, row);
    this.budget -= 1;
    let t0 = Date.now();
    const vp = await this.d.claude.vorpruefung(item, kontext);
    await this.kosten("vorpruefung", vp.usage);
    const haikuMs = Date.now() - t0;
    if (vp.result && !vp.result.marktrelevant) {
      await db.insertAnalysis(DB, row.id, this.now(), vp.result, null, vp.usage.model, haikuMs);
      await db.setStatus(DB, row.id, "irrelevant");
      return "irrelevant";
    }
    if (vp.result && !istKandidat(vp.result, cfg.sonnetAbScore)) {
      await db.insertAnalysis(DB, row.id, this.now(), vp.result, null, vp.usage.model, haikuMs);
      await db.setStatus(DB, row.id, "kein_kandidat");
      if (cfg.infoMeldungen && vp.result.instrumente.length) await this.info(item, vp.result);
      return "kein_kandidat";
    }
    if (await this.limitErreicht()) { await db.setStatus(DB, row.id, "limit"); return "limit"; }

    this.budget -= 1;
    t0 = Date.now();
    const an = await this.d.claude.analyse(item, kontext);
    await this.kosten("analyse", an.usage);
    await db.insertAnalysis(DB, row.id, this.now(), vp.result ?? { abgelehnt: true }, an.result, an.usage.model, Date.now() - t0);
    if (!an.result) { await db.setStatus(DB, row.id, "abgelehnt"); return "abgelehnt"; }
    await db.setStatus(DB, row.id, "analysiert");
    const a = an.result;
    if (!a.instrumente.length) return "keine_instrumente";

    const postZeit = new Date(item.publishedAt);
    const { zeilen, quotes } = await this.zeilenMitKursen(item, a);
    const ids = await db.insertSignals(DB, row.id, a.art, a.themen, this.now(), zeilen.map((z, k) => ({
      symbol: z.symbol, name: z.name, richtung: z.richtung, horizont: z.horizont, konfidenz: z.konfidenz, score: z.score,
      preis_beim_post: quotes[k].priceAtPost, preis_beim_signal: z.preis, bewegung_seit_post: z.move, eingepreist: z.eingepreist,
      vorlauf_24h: z.vorlauf ?? null, warnung_eingepreist: warntEingepreist(a.hauptrisiko),
    })));
    zeilen.forEach((z, k) => (z.id = ids[k]));
    // Papier-Depot: virtueller Kauf je Wert "steigt", auch unter Score 60 (Schatten-Depot). Kein echtes Geld.
    for (const z of zeilen) {
      if (z.richtung !== "steigt" || !z.preis) continue;
      await db.oeffnePosition(DB, z.id!, neuePosition(z.symbol, z.preis, this.now(), z.horizont, cfg.stopProzent, cfg.zielFaktor));
    }

    const gute = zeilen.filter((z) => z.score >= cfg.minScore && z.konfidenz >= cfg.minKonfidenz).sort((x, y) => y.score - x.score);
    if (!gute.length) {
      if (cfg.infoMeldungen) {
        const top = [...zeilen].sort((x, y) => y.score - x.score).slice(0, 5);
        await this.send(formatSignal(item, a, top, marketStatus(this.now()), "info_sonnet"));
      }
      return "unter_schwelle";
    }
    if (await this.send(formatSignal(item, a, gute, marketStatus(this.now()), cfg.beobachten))) {
      await db.markSent(DB, gute.map((z) => z.id!));
      await db.logLatency(DB, row.id, "post_bis_nachricht", this.now().getTime() - postZeit.getTime(), this.now());
      return "signal";
    }
    return "signal_nicht_gesendet";
  }

  /** Kurse zu den genannten Werten holen und Score, Bewegung seit dem Post und Vorlauf berechnen. */
  private async zeilenMitKursen(item: Item, a: Analyse): Promise<{ zeilen: Zeile[]; quotes: Quote[] }> {
    const { cfg } = this.d;
    const hit = await db.hitRate(this.d.db, a.art);
    const postZeit = new Date(item.publishedAt);
    this.budget -= a.instrumente.length;
    const quotes = await Promise.all(a.instrumente.map((i) => this.d.quotes.quote(i.yahoo_symbol, postZeit, this.now())));
    const zeilen: Zeile[] = a.instrumente.map((ins, k) => {
      const q = quotes[k];
      const ep = eingepreist(ins.richtung, q.movePct, cfg.schwelleProzent);
      return {
        symbol: ins.yahoo_symbol, name: ins.name, richtung: ins.richtung, horizont: ins.horizont, konfidenz: ins.konfidenz,
        score: score(ins.konfidenz, a.art, a.neu, ep, hit), preis: q.priceNow, move: q.movePct, eingepreist: ep,
        in_de_handelbar: ins.in_de_handelbar, alternative: ins.handelbare_alternative,
        vorschlag: q.priceNow ? vorschlag(q.priceNow, ins.richtung, cfg.stopProzent, cfg.zielFaktor) : null,
        vorlauf: q.vorlauf24h ?? null, ohneHandelSeit: q.ohneHandelSeit ?? null,
      };
    });
    return { zeilen, quotes };
  }

  /** 📰 Info zu einem marktrelevanten Post, den Haiku fuer Sonnet zu schwach fand: Einschaetzung plus aktuelle Kurse. */
  private async info(item: Item, v: Analyse, art: Meldung = "info_haiku"): Promise<void> {
    try {
      const a = { ...v, instrumente: [...v.instrumente].sort((x, y) => y.konfidenz - x.konfidenz).slice(0, 5) };
      const { zeilen } = await this.zeilenMitKursen(item, a);
      await this.send(formatSignal(item, a, zeilen, marketStatus(this.now()), art));
    } catch (e) {
      console.log(`Info-Meldung fehlgeschlagen: ${(e as Error).name}: ${(e as Error).message}`);
    }
  }

  /**
   * Papier-Bilanz: Kurs 1 Std., 1 Tag und 5 Tage nach der Analyse, wie im Backtest zur ersten Kerze danach. Solange die
   * Boerse zu ist, wird gewartet (sonst zaehlte ein unveraenderter Kurs als falsch), nach 5 Tagen ohne Kurs nicht mehr.
   */
  async nachbewertung(): Promise<number> {
    const DB = this.d.db;
    const n = Math.min(8, this.budget - 2);
    if (n <= 0) return 0;
    const jetzt = this.now();
    const faellig = await db.dueChecks(DB, jetzt, this.d.cfg.nachbewertungStunden, n);
    this.budget -= faellig.length;
    const verlaeufe = await Promise.all(faellig.map((c) => this.d.quotes.verlauf(c.symbol, new Date(c.created_at), jetzt).catch(() => null)));
    let fertig = 0;
    for (const [k, c] of faellig.entries()) {
      const ab = new Date(Date.parse(c.created_at) + c.stunden * 3600_000);
      const p = ersterKursAb(verlaeufe[k], ab, jetzt);
      if (p === null && jetzt.getTime() - ab.getTime() < NACHBEWERTUNG_WARTEN_STD * 3600_000) continue;
      await db.insertCheck(DB, c, jetzt, p, p === null ? null : renditeInRichtung(c.preis_beim_signal, p, c.richtung));
      fertig++;
    }
    if (fertig) this.log.push(`${fertig} Nachbewertungen`);
    return fertig;
  }

  /** Prueft offene Papier-Positionen gegen den Kursverlauf seit dem Kauf: Stop, Ziel oder Ende der Haltedauer. */
  async depotPruefen(): Promise<number> {
    const DB = this.d.db;
    const n = Math.min(8, this.budget - 2);
    if (n <= 0) return 0;
    const offen = await db.offenePositionen(DB, n);
    let zu = 0;
    for (const p of offen) {
      this.budget--;
      let v: Verlauf | null = null;
      try {
        v = await this.d.quotes.verlauf(p.symbol, new Date(p.eroeffnet_at), this.now());
      } catch (e) {
        this.log.push(`Depot ${p.symbol}: Kurse nicht abrufbar (${(e as Error).message})`);
      }
      const e = pruefe(p, v, this.now());
      await db.aktualisierePosition(DB, p.id, this.now(), e);
      if (e.status !== "offen") zu++;
    }
    if (offen.length) this.log.push(`Depot: ${offen.length} geprueft, ${zu} geschlossen`);
    return zu;
  }

  /** Kurze Tagesbilanz um 22 Uhr Berliner Zeit, damit du siehst, dass alles laeuft. */
  async tagesbilanz(): Promise<void> {
    if (!this.d.cfg.tagesbilanz) return;
    const t = berlin(this.start);
    if (t.minutes < 22 * 60 || t.minutes >= 22 * 60 + 10) return;
    const key = `bilanz_${t.date}`;
    if (await db.getState(this.d.db, key)) return;
    await db.setState(this.d.db, key, "1");
    const mitternacht = new Date(Date.parse(`${t.date}T00:00:00Z`) - berlinOffset(this.start) * 3600_000);
    const b = await db.tagesBilanz(this.d.db, db.iso(mitternacht), t.date);
    const p = await db.papierBilanz(this.d.db, 24);
    const papier = p.n ? `\nPapier-Bilanz (gemeldete Werte, nach 1 Tag): ${p.treffer} von ${p.n} richtig · Ø ${dePct(p.schnitt)}` : "";
    const depotZeile = (name: string, d: db.DepotStand) => `\n${name}: ${d.geschlossen} geschlossen ${deEuro(d.summeEur)}`
      + (d.offen ? ` · ${d.offen} offen ${deEuro(d.offenEur)}` : "");
    const alle = await db.depotStand(this.d.db);
    const depot = alle.offen + alle.geschlossen
      ? `\n📒 Papier-Depot (je 1.000 € virtuell)${depotZeile(this.d.cfg.beobachten ? "Gemeldet" : "Gesendet", await db.depotStand(this.d.db, true))}`
        + depotZeile("Alle Sonnet-Werte", alle)
      : "";
    await this.send(`🌙 <b>Tagesbilanz</b> ${t.ddmm}\nNeue Einträge: ${b.eintraege} · marktrelevant: ${b.relevant} · genau geprüft: ${b.sonnet}\n`
      + `${this.d.cfg.beobachten ? "Beobachtungen" : "Signale"}: ${b.signale} (davon gesendet: ${b.gesendet})\nClaude-Kosten heute: ${deNum(b.kosten, 3)} € von ${deNum(this.d.cfg.tageslimitEur)} €${papier}${depot}`);
  }
}
