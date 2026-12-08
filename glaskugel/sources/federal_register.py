"""Offiziell veroeffentlichte Praesidenten-Dokumente (Executive Orders, Proklamationen ...)."""
from __future__ import annotations

from datetime import datetime, timezone

from ..models import Item
from .base import Source

FIELDS = ["title", "document_number", "publication_date", "signing_date", "html_url",
          "abstract", "subtype", "executive_order_number"]


def parse_results(data: dict) -> list[Item]:
    out: list[Item] = []
    for d in data.get("results", []):
        date = d.get("signing_date") or d.get("publication_date")
        published = datetime.fromisoformat(date).replace(tzinfo=timezone.utc) if date else datetime.now(timezone.utc)
        eo = f" (EO {d['executive_order_number']})" if d.get("executive_order_number") else ""
        text = f"{d.get('subtype') or 'Presidential Document'}{eo}: {d.get('title', '')}\n{d.get('abstract') or ''}".strip()
        out.append(Item(
            source="federal_register", external_id=d["document_number"], published_at=published,
            text=text[:4000], url=d.get("html_url", ""), kind="presidential_action",
        ))
    return out


class FederalRegisterSource(Source):
    name = "federal_register"

    async def fetch(self) -> list[Item]:
        params = [("per_page", "20"), ("order", "newest"),
                  ("conditions[president]", "donald-trump"), ("conditions[type][]", "PRESDOCU")]
        params += [("fields[]", f) for f in FIELDS]
        r = await self.get(self.cfg["api_url"], params=params)
        return parse_results(r.json())
