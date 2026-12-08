"""Kursdaten ueber yfinance (kostenlos, inoffiziell). Austauschbar ueber die Klasse QuoteProvider."""
from __future__ import annotations

import logging
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

log = logging.getLogger(__name__)


@dataclass
class Quote:
    symbol: str
    price_at_post: float | None
    price_now: float | None

    @property
    def move_pct(self) -> float | None:
        if self.price_at_post and self.price_now:
            return (self.price_now / self.price_at_post - 1) * 100
        return None


class QuoteProvider:
    """Standard: yfinance. Fuer eine andere Datenquelle diese Klasse ersetzen."""

    def _history(self, symbol: str, since: datetime):
        import yfinance as yf  # erst hier laden, damit Tests ohne Netz laufen
        age = datetime.now(timezone.utc) - since
        if age < timedelta(days=5):
            period, interval = "5d", "5m"
        elif age < timedelta(days=55):
            period, interval = "60d", "30m"
        else:
            period, interval = "2y", "1h"
        df = yf.Ticker(symbol).history(period=period, interval=interval, prepost=True, auto_adjust=False)
        if df is None or df.empty:
            return None
        df.index = df.index.tz_convert("UTC")
        return df

    def quote(self, symbol: str, post_time: datetime) -> Quote:
        try:
            df = self._history(symbol, post_time)
        except Exception as e:  # Netzwerk, unbekanntes Symbol ...
            log.warning("Kurs fuer %s nicht abrufbar: %s", symbol, e)
            return Quote(symbol, None, None)
        if df is None:
            return Quote(symbol, None, None)
        closes = df["Close"].dropna()
        if closes.empty:
            return Quote(symbol, None, None)
        before = closes[closes.index <= post_time]
        # Referenz = letzter Kurs vor dem Post (bei geschlossener Boerse: letzter Schlusskurs)
        ref = float(before.iloc[-1]) if not before.empty else float(closes.iloc[0])
        return Quote(symbol, ref, float(closes.iloc[-1]))

    def price_now(self, symbol: str) -> float | None:
        q = self.quote(symbol, datetime.now(timezone.utc) - timedelta(hours=1))
        return q.price_now
