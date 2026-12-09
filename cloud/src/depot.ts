// Papier-Depot: virtueller Kauf je von Sonnet genanntem Wert "steigt", gleiche Regeln wie die Test-Strategie im Backtest.
// Ausgewertet wird getrennt: gemeldete Werte (Score ab 60, per Telegram) und alle Werte (Schatten-Depot).
// Kein echtes Geld, keine Orders. "faellt" wird nicht gehandelt (Leerverkauf nur mit Hebelprodukt, gesperrt).

export const DEPOT = { einsatzEur: 1000, gebuehrProOrderEur: 5, spreadProzent: 0.1 };
/** Haltedauer je Horizont in Stunden (wie im Backtest). */
export const HALTEDAUER_STD: Record<string, number> = { stunden: 4, "1_tag": 24, mehrere_tage: 72, wochen: 120 };

export interface Position {
  id: number; signal_id: number; symbol: string; eroeffnet_at: string; einstieg: number; stop: number; ziel: number;
  einsatz_eur: number; bis: string;
}

export interface Verlauf { t: number[]; c: number[]; step: number } // Kerzenbeginn (Sekunden), Schlusskurs, Kerzenlaenge

/** Ohne einen einzigen Kurs so lange nach Ablauf der Haltedauer: Wert aussortieren (z. B. Symbol bei Yahoo unbekannt). */
export const OHNE_KURSE_NACH_STD = 72;

export type Pruefung =
  | { status: "offen"; letzter: number | null }
  | { status: "ohne_kurse" }
  | { status: "geschlossen"; grund: "stop" | "ziel" | "zeit"; ausstieg: number; zeitpunkt: string; rendite: number; ergebnisEur: number };

/** Ergebnis in Euro nach Spread und zwei Orders (Kauf und Verkauf). */
export function ergebnisEur(einsatz: number, renditeProzent: number): number {
  return einsatz * ((renditeProzent - DEPOT.spreadProzent) / 100) - 2 * DEPOT.gebuehrProOrderEur;
}

/**
 * Geht die Kerzen nach dem Einstieg der Reihe nach durch (Schlusskurse, wie im Backtest):
 * zuerst Stop oder Ziel erreicht, sonst Verkauf zur ersten Kerze, die nach Ende der Haltedauer endet.
 * Fehlen Kurse bis dahin (Boerse zu), bleibt die Position offen; ganz ohne Kurse wird sie spaeter aussortiert.
 */
export function pruefe(p: Position, v: Verlauf | null, jetzt: Date): Pruefung {
  v ??= { t: [], c: [], step: 300 };
  const start = Date.parse(p.eroeffnet_at) / 1000;
  const bis = Date.parse(p.bis) / 1000;
  let letzter: number | null = null;
  for (let i = 0; i < v.t.length; i++) {
    const ende = v.t[i] + v.step;
    if (ende <= start) continue; // Kerze war beim Einstieg schon fertig
    const c = v.c[i];
    letzter = c;
    const zu = (grund: "stop" | "ziel" | "zeit") => {
      const rendite = (c / p.einstieg - 1) * 100;
      return { status: "geschlossen" as const, grund, ausstieg: c, zeitpunkt: new Date(Math.min(ende * 1000, jetzt.getTime())).toISOString(),
        rendite, ergebnisEur: ergebnisEur(p.einsatz_eur, rendite) };
    };
    if (c <= p.stop) return zu("stop");
    if (c >= p.ziel) return zu("ziel");
    if (ende >= bis) return zu("zeit");
  }
  if (letzter === null && jetzt.getTime() / 1000 > bis + OHNE_KURSE_NACH_STD * 3600) return { status: "ohne_kurse" };
  return { status: "offen", letzter };
}

export function neuePosition(symbol: string, preis: number, jetzt: Date, horizont: string, stopProzent: number, zielFaktor: number) {
  const stunden = HALTEDAUER_STD[horizont] ?? 24;
  return {
    symbol, einstieg: preis, stop: preis * (1 - stopProzent / 100), ziel: preis * (1 + (stopProzent * zielFaktor) / 100),
    einsatz_eur: DEPOT.einsatzEur, eroeffnet_at: jetzt.toISOString(), bis: new Date(jetzt.getTime() + stunden * 3600_000).toISOString(),
  };
}
