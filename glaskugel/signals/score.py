"""Signal-Score aus Konfidenz, Art der Aussage, Neuigkeitswert, Kursbewegung und Trefferquote."""
from __future__ import annotations

from dataclasses import dataclass

ART_GEWICHT = {
    "umgesetzte_massnahme": 1.0,
    "ankuendigung_mit_termin": 0.9,
    "drohung": 0.75,
    "meinung": 0.5,
}


def eingepreist(richtung: str, move_pct: float | None, schwelle: float) -> bool:
    if move_pct is None:
        return False
    return move_pct >= schwelle if richtung == "steigt" else move_pct <= -schwelle


def score(konfidenz: float, art: str, neu: bool, ist_eingepreist: bool, trefferquote: float | None) -> float:
    s = 100 * konfidenz * ART_GEWICHT.get(art, 0.5)
    s *= 1.0 if neu else 0.5
    s *= 0.5 if ist_eingepreist else 1.0
    if trefferquote is not None:
        s *= 0.5 + trefferquote   # 50 % Treffer -> neutral, 70 % -> x1,2, 30 % -> x0,8
    return round(max(0.0, min(100.0, s)), 1)


@dataclass
class Vorschlag:
    einstieg: float
    stop: float
    ziel: float


def vorschlag(preis: float, richtung: str, stop_pct: float, ziel_faktor: float) -> Vorschlag:
    if richtung == "steigt":
        return Vorschlag(preis, preis * (1 - stop_pct / 100), preis * (1 + stop_pct * ziel_faktor / 100))
    return Vorschlag(preis, preis * (1 + stop_pct / 100), preis * (1 - stop_pct * ziel_faktor / 100))


def rendite_in_richtung(preis_start: float, preis_jetzt: float, richtung: str) -> float:
    r = (preis_jetzt / preis_start - 1) * 100
    return r if richtung == "steigt" else -r
