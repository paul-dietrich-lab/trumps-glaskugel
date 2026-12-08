// Signal-Score aus Konfidenz, Art der Aussage, Neuigkeitswert, Kursbewegung und Trefferquote.
// Gleiche Logik wie glaskugel/signals/score.py auf dem PC.

export const ART_GEWICHT: Record<string, number> = {
  umgesetzte_massnahme: 1.0,
  ankuendigung_mit_termin: 0.9,
  drohung: 0.75,
  meinung: 0.5,
};

export function eingepreist(richtung: string, movePct: number | null, schwelle: number): boolean {
  if (movePct === null) return false;
  return richtung === "steigt" ? movePct >= schwelle : movePct <= -schwelle;
}

export function score(konfidenz: number, art: string, neu: boolean, istEingepreist: boolean, trefferquote: number | null): number {
  let s = 100 * konfidenz * (ART_GEWICHT[art] ?? 0.5);
  s *= neu ? 1.0 : 0.5;
  s *= istEingepreist ? 0.5 : 1.0;
  if (trefferquote !== null) s *= 0.5 + trefferquote; // 50 % Treffer = neutral, 70 % = x1,2, 30 % = x0,8
  return Math.round(Math.max(0, Math.min(100, s)) * 10) / 10;
}

export interface Vorschlag { einstieg: number; stop: number; ziel: number }

export function vorschlag(preis: number, richtung: string, stopPct: number, zielFaktor: number): Vorschlag {
  if (richtung === "steigt")
    return { einstieg: preis, stop: preis * (1 - stopPct / 100), ziel: preis * (1 + (stopPct * zielFaktor) / 100) };
  return { einstieg: preis, stop: preis * (1 + stopPct / 100), ziel: preis * (1 - (stopPct * zielFaktor) / 100) };
}

export function renditeInRichtung(preisStart: number, preisJetzt: number, richtung: string): number {
  const r = (preisJetzt / preisStart - 1) * 100;
  return richtung === "steigt" ? r : -r;
}
