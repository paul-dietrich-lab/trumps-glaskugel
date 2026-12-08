// Reine Rechenlogik des Backtests (ohne Netz, ohne Datenbank), damit sie getestet werden kann.
import type { Analyse, Vorpruefung } from "../src/claude";
import { eingepreist as istEingepreist, renditeInRichtung, score } from "../src/score";
import { kuerze } from "../src/text";

export interface Post { id: number; external_id: string; published_at: string; kind: string; text: string; url: string; image_urls: string }

/** Zeitfenster von je hoechstens 7 Tagen (der Feed liefert maximal 500 Posts pro Abruf). */
export function wochenFenster(von: string, bis: string): [string, string][] {
  const out: [string, string][] = [];
  const tag = 86_400_000;
  for (let t = Date.parse(`${von}T00:00:00Z`); t <= Date.parse(`${bis}T00:00:00Z`); t += 7 * tag) {
    const ende = Math.min(t + 6 * tag, Date.parse(`${bis}T00:00:00Z`));
    out.push([new Date(t).toISOString().slice(0, 10), new Date(ende).toISOString().slice(0, 10)]);
  }
  return out;
}

/** Kontext wie live: die bis zu 50 vorherigen Posts, neueste zuerst. Nur Posts VOR diesem (kein Blick in die Zukunft). */
export function kontextFuer(postsAufsteigend: Post[], index: number, anzahl = 50): string {
  const vorher = postsAufsteigend.slice(Math.max(0, index - anzahl), index).reverse();
  if (!vorher.length) return "(keine)";
  return vorher.map((p) => `- [truthsocial ${p.published_at.slice(0, 16)}] ${kuerze(p.text.split(/\s+/).join(" "), 220)}`).join("\n");
}

// Gemessene Kosten aus dem Live-Betrieb (08.12.2026), im Batch zum halben Preis
export const KOSTEN_EUR = { haiku: 0.0007 / 2, sonnet: 0.024 / 2 };

export function kostenSchaetzung(nHaiku: number, nSonnet: number): number {
  return nHaiku * KOSTEN_EUR.haiku + nSonnet * KOSTEN_EUR.sonnet;
}

// ---------- Kurse ----------

export interface Chart { t: number[]; c: number[] } // Kerzenbeginn (Sekunden) und Schlusskurs, 1-Stunden-Kerzen
const STD = 3600;

export function chartAusYahoo(data: any): Chart | null {
  const r = data?.chart?.result?.[0];
  if (!r?.timestamp) return null;
  const closes: (number | null)[] = r.indicators?.quote?.[0]?.close ?? [];
  const t: number[] = [], c: number[] = [];
  r.timestamp.forEach((ts: number, i: number) => {
    const x = closes[i];
    if (x !== null && x !== undefined && Number.isFinite(x)) { t.push(ts); c.push(x); }
  });
  return t.length ? { t, c } : null;
}

/** Schlusskurs der letzten Kerze, die bis zum Zeitpunkt schon fertig war. */
function kursVor(ch: Chart, sek: number): number | null {
  let p: number | null = null;
  for (let i = 0; i < ch.t.length && ch.t[i] + STD <= sek; i++) p = ch.c[i];
  return p;
}

/** Erste Kerze, die zum Zeitpunkt oder danach endet: [Index, Ende]. */
function ersteKerzeAb(ch: Chart, sek: number): number {
  for (let i = 0; i < ch.t.length; i++) if (ch.t[i] + STD >= sek) return i;
  return -1;
}

export const HALTEDAUER_STD: Record<string, number> = { stunden: 4, "1_tag": 24, mehrere_tage: 72, wochen: 120 };
export const HORIZONTE = [1, 24, 120];

export interface Bewertung {
  vorPost: number | null; einstieg: number | null; bewegungVorEinstieg: number | null;
  renditen: Record<number, number | null>; // in Signalrichtung, Prozent
  trade: { rendite: number; grund: "stop" | "ziel" | "zeit" } | null; // nur "steigt": Kauf mit Stop/Ziel
}

/**
 * Wie haette sich ein Signal entwickelt? Einstieg zum Schlusskurs der Stunde, in der das Signal ankommt
 * (Post + Verzoegerung). Realistisch fuer manuelles Ordern; bei geschlossener Boerse erst zur naechsten Stunde mit Kurs.
 */
export function bewerte(ch: Chart, postIso: string, richtung: string, horizont: string,
  opt = { verzoegerungMin: 5, stopProzent: 4, zielFaktor: 2 }): Bewertung {
  const post = Date.parse(postIso) / 1000;
  const vorPost = kursVor(ch, post);
  const ie = ersteKerzeAb(ch, post + opt.verzoegerungMin * 60);
  const leer: Bewertung = { vorPost, einstieg: null, bewegungVorEinstieg: null, renditen: {}, trade: null };
  if (ie < 0) return leer;
  const einstieg = ch.c[ie];
  const ende = ch.t[ie] + STD;
  const renditen: Record<number, number | null> = {};
  for (const h of HORIZONTE) {
    const ix = ersteKerzeAb(ch, ende + h * STD);
    renditen[h] = ix < 0 ? null : renditeInRichtung(einstieg, ch.c[ix], richtung);
  }
  let trade: Bewertung["trade"] = null;
  if (richtung === "steigt") {
    const bis = ende + (HALTEDAUER_STD[horizont] ?? 24) * STD;
    const ziel = opt.stopProzent * opt.zielFaktor;
    // Stuendlich pruefen: Stop, Ziel oder Ende der Haltedauer (fehlen Kurse bis dahin, zaehlt der Trade nicht)
    for (let i = ie + 1; i < ch.t.length; i++) {
      const r = (ch.c[i] / einstieg - 1) * 100;
      if (r <= -opt.stopProzent) { trade = { rendite: r, grund: "stop" }; break; }
      if (r >= ziel) { trade = { rendite: r, grund: "ziel" }; break; }
      if (ch.t[i] + STD >= bis) { trade = { rendite: r, grund: "zeit" }; break; }
    }
  }
  return {
    vorPost, einstieg, bewegungVorEinstieg: vorPost ? (einstieg / vorPost - 1) * 100 : null, renditen, trade,
  };
}

// ---------- Auswertung ----------

export interface Zeile {
  post_id: number; quelle: "haiku" | "sonnet"; art: string; neu: boolean; symbol: string; richtung: string; horizont: string;
  konfidenz: number; score: number; eingepreist: boolean; renditen: Record<number, number | null>;
  benchmark: Record<number, number | null>; trade: Bewertung["trade"];
}

/** Zeilen fuer alle Instrumente einer Analyse, mit Score wie live (Trefferquote im Backtest nicht verwendet). */
export function zeilenAus(postId: number, quelle: "haiku" | "sonnet", a: Analyse | Vorpruefung,
  bew: (symbol: string, richtung: string, horizont: string) => { b: Bewertung; bench: Record<number, number | null> } | null,
  schwelle = 2): Zeile[] {
  const out: Zeile[] = [];
  for (const ins of a.instrumente) {
    const r = bew(ins.yahoo_symbol, ins.richtung, ins.horizont);
    if (!r || r.b.einstieg === null) continue;
    const ep = istEingepreist(ins.richtung, r.b.bewegungVorEinstieg, schwelle);
    out.push({ post_id: postId, quelle, art: a.art, neu: a.neu, symbol: ins.yahoo_symbol, richtung: ins.richtung, horizont: ins.horizont,
      konfidenz: ins.konfidenz, score: score(ins.konfidenz, a.art, a.neu, ep, null), eingepreist: ep, renditen: r.b.renditen,
      benchmark: r.bench, trade: r.b.trade });
  }
  return out;
}

/** 95-%-Vertrauensbereich fuer eine Trefferquote (Wilson). */
export function wilson(treffer: number, n: number): [number, number] {
  if (!n) return [0, 0];
  const z = 1.96, p = treffer / n;
  const d = 1 + (z * z) / n;
  const m = (p + (z * z) / (2 * n)) / d;
  const w = (z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n))) / d;
  return [Math.max(0, m - w), Math.min(1, m + w)];
}

export interface Kennzahl {
  n: number; trefferquote: number | null; bereich: [number, number] | null; mittel: number | null; ueberSp500: number | null;
}

export function kennzahl(zeilen: Zeile[], h: number): Kennzahl {
  const mit = zeilen.filter((z) => z.renditen[h] !== null && z.renditen[h] !== undefined);
  if (!mit.length) return { n: 0, trefferquote: null, bereich: null, mittel: null, ueberSp500: null };
  const treffer = mit.filter((z) => (z.renditen[h] as number) > 0).length;
  const mittel = mit.reduce((s, z) => s + (z.renditen[h] as number), 0) / mit.length;
  const mitB = mit.filter((z) => z.benchmark[h] !== null && z.benchmark[h] !== undefined);
  const ueber = mitB.length ? mitB.reduce((s, z) => s + (z.renditen[h] as number) - (z.benchmark[h] as number), 0) / mitB.length : null;
  return { n: mit.length, trefferquote: treffer / mit.length, bereich: wilson(treffer, mit.length), mittel, ueberSp500: ueber };
}

export interface Strategie { trades: number; gewinnEur: number; proTradeEur: number | null; stops: number; ziele: number }

/** Nur Kaeufe ("steigt"), fester Einsatz, Gebuehren pro Order und Spread abgezogen. */
export function strategie(zeilen: Zeile[], opt = { einsatzEur: 1000, gebuehrProOrderEur: 5, spreadProzent: 0.1 }): Strategie {
  const trades = zeilen.filter((z) => z.richtung === "steigt" && z.trade);
  let gewinn = 0;
  for (const z of trades) gewinn += opt.einsatzEur * ((z.trade!.rendite - opt.spreadProzent) / 100) - 2 * opt.gebuehrProOrderEur;
  return { trades: trades.length, gewinnEur: Math.round(gewinn * 100) / 100,
    proTradeEur: trades.length ? Math.round((gewinn / trades.length) * 100) / 100 : null,
    stops: trades.filter((z) => z.trade!.grund === "stop").length, ziele: trades.filter((z) => z.trade!.grund === "ziel").length };
}
