"""Unterschriebene Massnahmen: whitehouse.gov/presidential-actions (RSS)."""
from __future__ import annotations

import xml.etree.ElementTree as ET

from ..models import Item
from .base import Source, parse_rfc822, strip_html


def parse_feed(xml_text: str) -> list[Item]:
    root = ET.fromstring(xml_text)
    out: list[Item] = []
    for it in root.iter("item"):
        def t(tag: str) -> str:
            el = it.find(tag)
            return (el.text or "").strip() if el is not None and el.text else ""
        link = t("link")
        cats = [c.text.strip() for c in it.findall("category") if c.text]
        summary = strip_html(t("description"))
        title = t("title")
        text = f"{title}\n[{', '.join(cats)}]\n{summary}".strip()
        out.append(Item(
            source="whitehouse", external_id=t("guid") or link,
            published_at=parse_rfc822(t("pubDate")), text=text[:4000], url=link,
            kind="presidential_action",
        ))
    return out


class WhiteHouseSource(Source):
    name = "whitehouse"

    async def fetch(self) -> list[Item]:
        r = await self.get(self.cfg["feed_url"])
        return parse_feed(r.text)
