"""Truth-Social-Posts ueber den RSS-Feed des oeffentlichen Archivs trumpstruth.org."""
from __future__ import annotations

import xml.etree.ElementTree as ET

from ..models import Item
from .base import Source, parse_rfc822, strip_html


def _t(el: ET.Element, tag: str) -> str:
    """Text eines Kind-Elements, Namespace egal ({*}tag)."""
    found = el.find(tag)
    return found.text.strip() if found is not None and found.text else ""


def parse_feed(xml_text: str) -> list[Item]:
    root = ET.fromstring(xml_text)
    items: list[Item] = []
    for it in root.iter("item"):
        link = _t(it, "link")
        orig_id = _t(it, "{*}originalId") or link
        post_type = _t(it, "{*}postType") or "original"
        if _t(it, "{*}removed").lower() == "true":
            continue
        title = _t(it, "title")
        desc = strip_html(_t(it, "description"))
        text = desc or title
        images = [m.get("url") for m in it.findall("{*}content")
                  if m.get("medium") == "image" and m.get("url")]
        # Bei Reposts/Zitaten haengen Medien am Referenz-Element
        for ref in it.findall("{*}reference"):
            images += [m.get("url") for m in ref.findall("{*}content")
                       if m.get("medium") == "image" and m.get("url")]
        items.append(Item(
            source="truthsocial",
            external_id=orig_id,
            published_at=parse_rfc822(_t(it, "pubDate")),
            text=text,
            url=_t(it, "{*}originalUrl") or link,
            kind={"original": "post", "quote": "quote", "repost": "repost"}.get(post_type, "post"),
            image_urls=images,
        ))
    return items


class TruthSocialSource(Source):
    name = "truthsocial"

    async def fetch(self) -> list[Item]:
        r = await self.get(self.cfg["feed_url"], params={"limit": 50})
        return parse_feed(r.text)
