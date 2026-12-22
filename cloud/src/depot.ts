// Papier-Depot: virtueller Kauf je von Sonnet genanntem Wert "steigt", gleiche Regeln wie die Test-Strategie im Backtest.
// Ausgewertet wird getrennt: gemeldete Werte (Score ab 60, per Telegram) und alle Werte (Schatten-Depot).
// Kein echtes Geld, keine Orders. "faellt" wird nicht gehandelt (Leerverkauf nur mit Hebelprodukt, gesperrt).

import { handelbar, handelbarAb } from "./time";

export const DEPOT = { einsatzEur: 1000, gebuehrProOrderEur: 5, spreadProzent: 0.1 };
/** Haltedauer je Horizont in Stunden (wie im Backtest). */
export const HALTEDAUER_STD: Record<string, number> = { stunden: 4, "1_tag": 24, mehrere_tage: 72, wochen: 120 };

export interface Position {
  id: number; signal_id: number; symbol: string; eroeffnet_at: string; einstieg: number; stop: number; ziel: number;
  einsatz_eur: number; bis: string;
  einstieg_bestaetigt?: number; // 0: Kaufkurs ist noch der Kurs bei der Analyse, 1: erster handelbarer Kurs steht fest
}

/** Tatsaechlicher Kauf: erster Kurs, zu dem du hattest handeln koennen. Stop, Ziel und Haltedauer ruecken mit. */
export interface Einstieg { preis: number; zeit: string; stop: number; ziel: number; bis: string }

export interface Verlauf { t: number[]; c: number[]; step: number } // Kerzenbeginn (Sekunden), Schlusskurs, Kerzenlaenge

/** Ohne einen einzigen Kurs so lange nach Ablauf der Haltedauer: Wert aussortieren (z. B. Symbol bei Yahoo unbekannt). */
export const OHNE_KURSE_NACH_STD = 72;

export type Pruefung =
  | { status: "offen"; letzter: number | null; einstieg?: Einstieg }
  | { status: "ohne_kurse" }
  | { status: "geschlossen"; grund: "stop" | "ziel" | "zeit"; ausstieg: number; zeitpunkt: string; rendite: number; ergebnisEur: number;
      einstieg?: Einstieg };

/** Ergebnis in Euro nach Spread und zwei Orders (Kauf und Verkauf). */
export function ergebnisEur(einsatz: number, renditeProzent: number): number {
  return einsatz * ((renditeProzent - DEPOT.spreadProzent) / 100) - 2 * DEPOT.gebuehrProOrderEur;
}

/**
 * Kauf zum ersten Kurs, zu dem du hattest handeln koennen: Kerze, die nach dem Signal endet, aber fruehestens
 * ab Mo bis Fr 7:30 Uhr (nachts, am Wochenende oder Feiertag also erst am naechsten Handelstag). Danach die Kerzen
 * der Reihe nach (Schlusskurse, wie im Backtest): zuerst Stop oder Ziel erreicht, sonst Verkauf zur ersten Kerze, die
 * nach Ende der Haltedauer endet. Auch verkauft wird nur, wenn du handeln kannst (nicht in der US-Nachboerse nach
 * 23 Uhr). Fehlen Kurse (Boerse zu), bleibt die Position offen; ganz ohne Kurse wird sie spaeter aussortiert.
 */
export function pruefe(pos: Position, v: Verlauf | null, jetzt: Date): Pruefung {
  v ??= { t: [], c: [], step: 300 };
  let p = pos;
  let einstieg: Einstieg | undefined;
  let letzter: number | null = null;
  let ab = 0;
  if (!pos.einstieg_bestaetigt) {
    const handel = handelbarAb(new Date(pos.eroeffnet_at)).getTime() / 1000;
    const e = v.t.findIndex((t) => t + v.step > handel && handelbar(new Date(Math.min((t + v.step) * 1000, jetzt.getTime()))));
    if (e < 0) {
      const frist = Math.max(Date.parse(pos.bis) / 1000, handel) + OHNE_KURSE_NACH_STD * 3600; // lange Feiertage zaehlen nicht mit
      if (jetzt.getTime() / 1000 > frist) return { status: "ohne_kurse" };
      return { status: "offen", letzter: null };
    }
    const preis = v.c[e];
    const f = preis / pos.einstieg;
    const zeit = Math.min((v.t[e] + v.step) * 1000, jetzt.getTime());
    const dauer = Date.parse(pos.bis) - Date.parse(pos.eroeffnet_at);
    einstieg = { preis, zeit: new Date(zeit).toISOString(), stop: pos.stop * f, ziel: pos.ziel * f, bis: new Date(zeit + dauer).toISOString() };
    p = { ...pos, einstieg: preis, stop: einstieg.stop, ziel: einstieg.ziel, eroeffnet_at: einstieg.zeit, bis: einstieg.bis, einstieg_bestaetigt: 1 };
    letzter = preis;
    ab = e + 1;
  }
  const start = Date.parse(p.eroeffnet_at) / 1000;
  const bis = Date.parse(p.bis) / 1000;
  for (let i = ab; i < v.t.length; i++) {
    const ende = v.t[i] + v.step;
    if (ende <= start) continue; // Kerze war beim Einstieg schon fertig
    const c = v.c[i];
    letzter = c;
    const zu = (grund: "stop" | "ziel" | "zeit") => {
      const rendite = (c / p.einstieg - 1) * 100;
      return { status: "geschlossen" as const, grund, ausstieg: c, zeitpunkt: new Date(Math.min(ende * 1000, jetzt.getTime())).toISOString(),
        rendite, ergebnisEur: ergebnisEur(p.einsatz_eur, rendite), ...(einstieg ? { einstieg } : {}) };
    };
    const grund = c <= p.stop ? "stop" : c >= p.ziel ? "ziel" : ende >= bis ? "zeit" : null;
    if (grund && handelbar(new Date(Math.min(ende * 1000, jetzt.getTime())))) return zu(grund);
  }
  if (letzter === null && jetzt.getTime() / 1000 > bis + OHNE_KURSE_NACH_STD * 3600) return { status: "ohne_kurse" };
  return { status: "offen", letzter, ...(einstieg ? { einstieg } : {}) };
}

export function neuePosition(symbol: string, preis: number, jetzt: Date, horizont: string, stopProzent: number, zielFaktor: number) {
  const stunden = HALTEDAUER_STD[horizont] ?? 24;
  return {
    symbol, einstieg: preis, stop: preis * (1 - stopProzent / 100), ziel: preis * (1 + (stopProzent * zielFaktor) / 100),
    einsatz_eur: DEPOT.einsatzEur, eroeffnet_at: jetzt.toISOString(), bis: new Date(jetzt.getTime() + stunden * 3600_000).toISOString(),
  };
}
