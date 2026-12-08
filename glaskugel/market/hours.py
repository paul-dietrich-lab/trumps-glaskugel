"""Grobe Handelszeiten (ohne Feiertage) fuer die Anzeige in der Nachricht."""
from __future__ import annotations

from datetime import datetime, time
from zoneinfo import ZoneInfo

NY = ZoneInfo("America/New_York")
BERLIN = ZoneInfo("Europe/Berlin")


def us_status(now: datetime) -> str:
    t = now.astimezone(NY)
    if t.weekday() >= 5:
        return "US-Börse: Wochenende"
    c = t.time()
    if time(9, 30) <= c < time(16, 0):
        return "US-Börse: offen"
    if time(4, 0) <= c < time(9, 30):
        return "US-Börse: vorbörslich"
    if time(16, 0) <= c < time(20, 0):
        return "US-Börse: nachbörslich"
    return "US-Börse: geschlossen"


def de_status(now: datetime) -> str:
    t = now.astimezone(BERLIN)
    c = t.time()
    if t.weekday() < 5 and time(8, 0) <= c < time(22, 0):
        return "Tradegate/LS: offen"
    if t.weekday() < 5 and (time(7, 30) <= c < time(8, 0) or time(22, 0) <= c < time(23, 0)):
        return "LS Exchange: offen (breitere Spreads)"
    return "Tradegate/LS: geschlossen"


def market_status(now: datetime) -> str:
    return f"{us_status(now)} · {de_status(now)}"
