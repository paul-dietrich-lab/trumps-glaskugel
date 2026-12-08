"""Kostenberechnung und Tageslimit fuer die Claude API."""
from __future__ import annotations

from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

from ..db import DB, utcnow

BERLIN = ZoneInfo("Europe/Berlin")


def today_berlin(now: datetime | None = None) -> str:
    return (now or utcnow()).astimezone(BERLIN).date().isoformat()


def usage_dict(usage: Any) -> dict[str, int]:
    g = lambda name: int(getattr(usage, name, 0) or 0)  # noqa: E731
    return {
        "input": g("input_tokens"),
        "output": g("output_tokens"),
        "cache_read": g("cache_read_input_tokens"),
        "cache_write": g("cache_creation_input_tokens"),
    }


class CostGuard:
    def __init__(self, db: DB, cfg: dict[str, Any]):
        self.db = db
        self.limit_eur = float(cfg["kosten"]["tageslimit_eur"])
        self.rate = float(cfg["kosten"]["usd_zu_eur"])
        self.prices = cfg["kosten"]["preise_usd_pro_mio"]

    def price_for(self, model: str) -> dict[str, float]:
        if model in self.prices:
            return self.prices[model]
        for known, p in self.prices.items():   # z. B. Modell-ID mit Zusatz
            if model.startswith(known):
                return p
        # Unbekanntes Modell (z. B. Ausweichmodell): vorsichtig mit dem teuersten Preis rechnen
        return max(self.prices.values(), key=lambda p: p["output"])

    def cost_eur(self, model: str, u: dict[str, int]) -> float:
        p = self.price_for(model)
        usd = (u["input"] * p["input"] + u["output"] * p["output"]
               + u["cache_read"] * p.get("cache_read", p["input"])
               + u["cache_write"] * p.get("cache_write", p["input"])) / 1_000_000
        return usd * self.rate

    def spent_today(self) -> float:
        return self.db.cost_for_day(today_berlin())

    def allowed(self) -> bool:
        return self.spent_today() < self.limit_eur

    def record(self, model: str, purpose: str, usage: Any) -> float:
        u = usage_dict(usage)
        c = self.cost_eur(model, u)
        self.db.add_cost(today_berlin(), model, purpose, u, c)
        return c
