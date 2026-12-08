"""Telegram-Benachrichtigung (Bot-API, HTML-Format)."""
from __future__ import annotations

import html
import logging
from datetime import datetime
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from ..netsetup import ssl_context

log = logging.getLogger(__name__)
BERLIN = ZoneInfo("Europe/Berlin")

HORIZONT_TEXT = {"stunden": "Stunden", "1_tag": "1 Tag", "mehrere_tage": "mehrere Tage", "wochen": "Wochen"}
ART_TEXT = {"meinung": "Meinung", "drohung": "Drohung",
            "ankuendigung_mit_termin": "Ankündigung mit Termin", "umgesetzte_massnahme": "umgesetzte Maßnahme"}


def de_num(x: float, nach: int = 2) -> str:
    return f"{x:,.{nach}f}".replace(",", "X").replace(".", ",").replace("X", ".")


def de_pct(x: float | None) -> str:
    return "–" if x is None else f"{'+' if x >= 0 else '−'}{de_num(abs(x), 1)} %"


class Telegram:
    def __init__(self, token: str, chat_id: str):
        self.token = token
        self.chat_id = chat_id

    @property
    def configured(self) -> bool:
        return bool(self.token and self.chat_id)

    async def send(self, text: str) -> bool:
        if not self.configured:
            log.warning("Telegram nicht eingerichtet, Nachricht nicht gesendet")
            return False
        url = f"https://api.telegram.org/bot{self.token}/sendMessage"
        try:
            async with httpx.AsyncClient(timeout=20, verify=ssl_context()) as c:
                r = await c.post(url, json={"chat_id": self.chat_id, "text": text[:4000],
                                            "parse_mode": "HTML", "disable_web_page_preview": True})
            if r.status_code != 200:
                log.error("Telegram-Fehler: HTTP %s", r.status_code)
                return False
            return True
        except httpx.HTTPError as e:  # Token nie loggen
            log.error("Telegram nicht erreichbar: %s", type(e).__name__)
            return False


def format_signal(item: Any, analyse: Any, zeilen: list[dict[str, Any]], marktstatus: str) -> str:
    e = html.escape
    zeit = item.published_at.astimezone(BERLIN).strftime("%d.%m. %H:%M")
    text = " ".join(item.text.split())
    if len(text) > 300:
        text = text[:297] + "…"
    best = max(z["score"] for z in zeilen)
    out = [f"🔮 <b>Signal</b> · Score {de_num(best, 0)}/100",
           f"<i>{zeit} Uhr:</i> „{e(text)}“ <a href=\"{e(item.url)}\">Link</a>",
           f"Art: {ART_TEXT.get(analyse.art, analyse.art)} · {'neu' if analyse.neu else 'Wiederholung'}"
           f" · Themen: {e(', '.join(analyse.themen))}", ""]
    for z in zeilen:
        pfeil = "📈" if z["richtung"] == "steigt" else "📉"
        out.append(f"{pfeil} <b>{e(z['symbol'])}</b> ({e(z['name'])}) {z['richtung']} · "
                   f"{HORIZONT_TEXT.get(z['horizont'], z['horizont'])} · Konfidenz {de_num(z['konfidenz'], 2)} · "
                   f"Score {de_num(z['score'], 0)}")
        if z.get("preis"):
            out.append(f"   Kurs {de_num(z['preis'])} · seit Post {de_pct(z.get('move'))}"
                       + (" · ⚠️ schon eingepreist" if z.get("eingepreist") else ""))
        if z.get("vorschlag"):
            v = z["vorschlag"]
            if z["richtung"] == "steigt":
                out.append(f"   Vorschlag: Einstieg ~{de_num(v.einstieg)} · Stop {de_num(v.stop)} · Ziel {de_num(v.ziel)}")
            else:
                out.append(f"   Vorschlag: meiden bzw. Bestand prüfen · Ziel {de_num(v.ziel)} · "
                           f"ungültig über {de_num(v.stop)} (Short nur mit Hebelprodukt, gesperrt)")
        if not z["in_de_handelbar"] and z.get("alternative"):
            out.append(f"   In DE handelbar über: {e(z['alternative'])}")
    out += ["", f"⚠️ <b>Hauptrisiko:</b> {e(analyse.hauptrisiko)}",
            f"💬 {e(analyse.begruendung)}",
            f"🕒 {marktstatus}",
            "<i>Signal mit Unsicherheit, keine Garantie. Die Entscheidung liegt bei dir.</i>"]
    return "\n".join(out)
