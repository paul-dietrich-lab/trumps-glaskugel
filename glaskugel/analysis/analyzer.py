"""Zweistufige Analyse: Haiku als guenstiger Vorfilter, Sonnet nur fuer relevante Eintraege."""
from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass
from typing import Any

import anthropic
from pydantic import ValidationError

from ..db import DB
from ..models import ANALYSE_SCHEMA, VORFILTER_SCHEMA, Analyse, Item, Vorfilter
from .costs import CostGuard
from .prompts import VORFILTER_SYSTEM, analyse_system, format_context, item_block

log = logging.getLogger(__name__)


class LimitReached(Exception):
    """Tageslimit fuer API-Kosten erreicht."""


@dataclass
class Ergebnis:
    vorfilter: Vorfilter
    analyse: Analyse | None
    model: str
    latency_ms: int


def _first_text(resp: Any) -> str:
    for b in resp.content:
        if getattr(b, "type", None) == "text":
            return b.text
    raise ValueError("Antwort ohne Textblock")


class Analyzer:
    def __init__(self, client: anthropic.AsyncAnthropic, db: DB, costs: CostGuard,
                 cfg: dict[str, Any], mapping: dict[str, Any]):
        self.client = client
        self.db = db
        self.costs = costs
        a = cfg["analyse"]
        self.pre_model = a["vorfilter_modell"]
        self.main_model = a["analyse_modell"]
        self.effort = a.get("analyse_effort", "medium")
        self.ctx_n = int(a.get("kontext_anzahl_posts", 50))
        self.max_images = int(a.get("max_bilder_pro_post", 2))
        self.system_main = analyse_system(mapping)

    async def vorfilter(self, item: Item) -> Vorfilter:
        if not self.costs.allowed():
            raise LimitReached()
        resp = await self.client.messages.create(
            model=self.pre_model,
            max_tokens=400,
            thinking={"type": "disabled"},
            output_config={"format": {"type": "json_schema", "schema": VORFILTER_SCHEMA}},
            system=VORFILTER_SYSTEM,
            messages=[{"role": "user", "content": item_block(item)}],
        )
        self.costs.record(resp.model, "vorfilter", resp.usage)
        if resp.stop_reason == "refusal":
            return Vorfilter(marktrelevant=False, grund="Modell hat die Bewertung abgelehnt")
        return Vorfilter.model_validate(json.loads(_first_text(resp)))

    async def hauptanalyse(self, item: Item, item_id: int | None) -> Analyse | None:
        if not self.costs.allowed():
            raise LimitReached()
        context = format_context(self.db.recent_texts(self.ctx_n, before_id=item_id))
        content: list[dict[str, Any]] = []
        for url in item.image_urls[: self.max_images]:
            content.append({"type": "image", "source": {"type": "url", "url": url}})
        content.append({"type": "text", "text": (
            f"Letzte Eintraege als Kontext (neueste zuerst):\n{context}\n\n"
            f"--- Zu bewerten ---\n{item_block(item)}")})
        resp = await self.client.beta.messages.create(
            model=self.main_model,
            max_tokens=8000,
            betas=["server-side-fallback-2026-07-01"],
            fallbacks="default",   # bei einer Ablehnung springt automatisch ein anderes Modell ein
            output_config={"effort": self.effort,
                           "format": {"type": "json_schema", "schema": ANALYSE_SCHEMA}},
            system=[{"type": "text", "text": self.system_main, "cache_control": {"type": "ephemeral"}}],
            messages=[{"role": "user", "content": content}],
        )
        self.costs.record(resp.model, "analyse", resp.usage)
        if resp.stop_reason == "refusal":
            log.warning("Analyse abgelehnt fuer Eintrag %s", item_id)
            return None
        if resp.stop_reason == "max_tokens":
            raise ValueError("Analyse abgeschnitten (max_tokens)")
        return Analyse.model_validate(json.loads(_first_text(resp)))

    async def run(self, item: Item, item_id: int | None) -> Ergebnis:
        t0 = time.monotonic()
        vf = await self.vorfilter(item)
        analyse = None
        model = self.pre_model
        if vf.marktrelevant:
            try:
                analyse = await self.hauptanalyse(item, item_id)
                model = self.main_model
            except ValidationError as e:
                log.error("Analyse ungueltig: %s", e)
        ms = int((time.monotonic() - t0) * 1000)
        return Ergebnis(vf, analyse, model, ms)
