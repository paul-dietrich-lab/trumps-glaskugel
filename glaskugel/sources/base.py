from __future__ import annotations

import html
import re
from email.utils import parsedate_to_datetime
from datetime import datetime, timezone
from typing import Any

import httpx

from ..models import Item
from ..netsetup import ssl_context

USER_AGENT = "Glaskugel/0.1 (private research tool)"
_TAG = re.compile(r"<[^>]+>")


def strip_html(s: str) -> str:
    s = re.sub(r"<br\s*/?>|</p>", "\n", s or "", flags=re.I)
    s = _TAG.sub("", s)
    s = html.unescape(s)
    return re.sub(r"\n{3,}", "\n\n", s).strip()


def parse_rfc822(s: str) -> datetime:
    dt = parsedate_to_datetime(s.strip())
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


class Source:
    name = "base"

    def __init__(self, cfg: dict[str, Any]):
        self.cfg = cfg
        self.interval = int(cfg.get("intervall_sekunden", 300))

    async def get(self, url: str, params: dict | None = None) -> httpx.Response:
        async with httpx.AsyncClient(timeout=30, headers={"User-Agent": USER_AGENT}, follow_redirects=True,
                                     verify=ssl_context()) as c:
            r = await c.get(url, params=params)
            r.raise_for_status()
            return r

    async def fetch(self) -> list[Item]:  # pragma: no cover - abstrakt
        raise NotImplementedError
