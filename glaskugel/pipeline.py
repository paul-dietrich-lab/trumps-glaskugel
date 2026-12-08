"""Verarbeitet einen neuen Eintrag: Analyse -> Markt-Check -> Score -> Telegram."""
from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass
from typing import Any

from .analysis.analyzer import Analyzer, LimitReached
from .analysis.costs import CostGuard, today_berlin
from .db import DB, utcnow
from .market.hours import market_status
from .market.quotes import QuoteProvider
from .models import Item
from .notify.telegram import Telegram, format_signal
from .signals.score import eingepreist, rendite_in_richtung, score, vorschlag

log = logging.getLogger(__name__)


@dataclass
class Pipeline:
    db: DB
    analyzer: Analyzer
    quotes: QuoteProvider
    telegram: Telegram
    costs: CostGuard
    cfg: dict[str, Any]

    async def process(self, item: Item, item_id: int) -> str:
        try:
            erg = await self.analyzer.run(item, item_id)
        except LimitReached:
            self.db.set_item_status(item_id, "limit")
            await self._limit_hinweis()
            return "limit"
        except Exception as e:
            log.exception("Analyse fehlgeschlagen fuer Eintrag %s: %s", item_id, type(e).__name__)
            self.db.set_item_status(item_id, "fehler")
            return "fehler"

        self.db.insert_analysis(item_id, erg.vorfilter.model_dump(),
                                erg.analyse.model_dump() if erg.analyse else None, erg.model, erg.latency_ms)
        self.db.log_latency(item_id, "analyse", erg.latency_ms)
        if not erg.vorfilter.marktrelevant or erg.analyse is None:
            self.db.set_item_status(item_id, "irrelevant")
            return "irrelevant"
        self.db.set_item_status(item_id, "analysiert")
        if not erg.analyse.instrumente:
            return "keine_instrumente"

        m = self.cfg["markt"]
        s = self.cfg["signale"]
        hit = self.db.hit_rate(erg.analyse.art)
        zeilen = []
        for ins in erg.analyse.instrumente:
            q = await asyncio.to_thread(self.quotes.quote, ins.yahoo_symbol, item.published_at)
            ep = eingepreist(ins.richtung, q.move_pct, float(m["eingepreist_schwelle_prozent"]))
            sc = score(ins.konfidenz, erg.analyse.art, erg.analyse.neu, ep, hit)
            sid = self.db.insert_signal(
                item_id=item_id, symbol=ins.yahoo_symbol, name=ins.name, richtung=ins.richtung,
                horizont=ins.horizont, art=erg.analyse.art, themen=json.dumps(erg.analyse.themen, ensure_ascii=False),
                konfidenz=ins.konfidenz, score=sc, preis_beim_post=q.price_at_post,
                preis_beim_signal=q.price_now, bewegung_seit_post=q.move_pct, eingepreist=int(ep))
            zeilen.append({
                "id": sid, "symbol": ins.yahoo_symbol, "name": ins.name, "richtung": ins.richtung,
                "horizont": ins.horizont, "konfidenz": ins.konfidenz, "score": sc, "preis": q.price_now,
                "move": q.move_pct, "eingepreist": ep, "in_de_handelbar": ins.in_de_handelbar,
                "alternative": ins.handelbare_alternative,
                "vorschlag": vorschlag(q.price_now, ins.richtung, float(m["stop_loss_prozent"]),
                                       float(m["ziel_faktor"])) if q.price_now else None,
            })
        gute = [z for z in zeilen if z["score"] >= float(s["min_score"]) and z["konfidenz"] >= float(s["min_konfidenz"])]
        if not gute:
            log.info("Eintrag %s: kein Signal ueber dem Mindest-Score", item_id)
            return "unter_schwelle"
        gute.sort(key=lambda z: -z["score"])
        text = format_signal(item, erg.analyse, gute, market_status(utcnow()))
        if await self.telegram.send(text):
            self.db.mark_signal_sent(z["id"] for z in gute)
            ms = int((utcnow() - item.published_at).total_seconds() * 1000)
            self.db.log_latency(item_id, "post_bis_nachricht", ms)
        return "signal"

    async def _limit_hinweis(self) -> None:
        key = f"limit_hinweis_{today_berlin()}"
        if self.db.get_state(key):
            return
        self.db.set_state(key, "1")
        await self.telegram.send(
            f"⏸️ Tageslimit für Claude erreicht ({self.costs.spent_today():.2f} € von {self.costs.limit_eur:.2f} €). "
            "Neue Posts werden weiter gesammelt, aber erst morgen wieder analysiert.")

    def nachbewertung(self) -> int:
        """Prueft faellige Signale nach 1 Std / 1 Tag / 5 Tagen. Laeuft synchron (im Thread aufrufen)."""
        stunden = [int(h) for h in self.cfg["signale"]["nachbewertung_stunden"]]
        n = 0
        for row, h in self.db.due_checks(stunden, utcnow()):
            preis = self.quotes.price_now(row["symbol"])
            if preis is None:
                continue
            r = rendite_in_richtung(row["preis_beim_signal"], preis, row["richtung"])
            self.db.insert_check(row["id"], h, preis, r, r > 0)
            n += 1
        return n
