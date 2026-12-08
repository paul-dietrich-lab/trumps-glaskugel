// API-Kosten in Euro. Unbekannte Modelle (z. B. ein automatisches Ersatzmodell) werden vorsichtig teuer gerechnet.
import type { Usage } from "./claude";

// US-Dollar pro 1 Mio. Tokens: Eingabe, Ausgabe, Cache lesen, Cache schreiben
export const PREISE: Record<string, [number, number, number, number]> = {
  "claude-haiku-5-5": [0.1, 0.5, 0.01, 0.125],
  "claude-sonnet-5-5": [2, 10, 0.1, 2.5],
  "claude-sonnet-5": [2, 10, 0.2, 2.5],
};
const VORSICHTIG: [number, number, number, number] = [5, 25, 0.5, 6.25];

export function preisFuer(model: string): [number, number, number, number] {
  const key = Object.keys(PREISE).sort((a, b) => b.length - a.length).find((k) => model.startsWith(k));
  return key ? PREISE[key] : VORSICHTIG;
}

export function kostenEur(u: Usage, usdZuEur: number): number {
  const [i, o, cr, cw] = preisFuer(u.model);
  const usd = (u.input * i + u.output * o + u.cache_read * cr + u.cache_write * cw) / 1_000_000;
  return Math.round(usd * usdZuEur * 1e6) / 1e6;
}
