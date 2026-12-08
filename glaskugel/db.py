"""SQLite-Speicher. Intern alles in UTC (ISO-8601)."""
from __future__ import annotations

import json
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

from .models import Item

SCHEMA = """
CREATE TABLE IF NOT EXISTS items (
    id INTEGER PRIMARY KEY,
    source TEXT NOT NULL,
    external_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    published_at TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    text TEXT NOT NULL,
    url TEXT NOT NULL,
    image_urls TEXT NOT NULL DEFAULT '[]',
    status TEXT NOT NULL DEFAULT 'neu',      -- neu | uebersprungen | irrelevant | analysiert | fehler | limit
    UNIQUE(source, external_id)
);
CREATE TABLE IF NOT EXISTS analyses (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id),
    created_at TEXT NOT NULL,
    prefilter_json TEXT,
    analysis_json TEXT,
    model TEXT,
    latency_ms INTEGER
);
CREATE TABLE IF NOT EXISTS signals (
    id INTEGER PRIMARY KEY,
    item_id INTEGER NOT NULL REFERENCES items(id),
    created_at TEXT NOT NULL,
    symbol TEXT NOT NULL,
    name TEXT,
    richtung TEXT NOT NULL,
    horizont TEXT,
    art TEXT,
    themen TEXT,
    konfidenz REAL,
    score REAL,
    preis_beim_post REAL,
    preis_beim_signal REAL,
    bewegung_seit_post REAL,
    eingepreist INTEGER,
    gesendet INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS signal_checks (
    id INTEGER PRIMARY KEY,
    signal_id INTEGER NOT NULL REFERENCES signals(id),
    stunden INTEGER NOT NULL,
    checked_at TEXT NOT NULL,
    preis REAL,
    rendite REAL,           -- in Prozent, in Signalrichtung gerechnet
    treffer INTEGER,
    UNIQUE(signal_id, stunden)
);
CREATE TABLE IF NOT EXISTS api_costs (
    id INTEGER PRIMARY KEY,
    created_at TEXT NOT NULL,
    day TEXT NOT NULL,       -- Kalendertag in deutscher Zeit
    model TEXT NOT NULL,
    purpose TEXT NOT NULL,
    input_tokens INTEGER, output_tokens INTEGER,
    cache_read_tokens INTEGER, cache_write_tokens INTEGER,
    cost_eur REAL NOT NULL
);
CREATE TABLE IF NOT EXISTS latency (
    id INTEGER PRIMARY KEY,
    item_id INTEGER, step TEXT NOT NULL, ms INTEGER NOT NULL, created_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT);
"""


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds")


def parse_iso(s: str) -> datetime:
    return datetime.fromisoformat(s)


class DB:
    def __init__(self, path: Path | str):
        path = Path(path)
        if str(path) != ":memory:":
            path.parent.mkdir(parents=True, exist_ok=True)
        self.conn = sqlite3.connect(str(path))
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)
        self.conn.commit()

    # ---- state ----
    def get_state(self, key: str) -> str | None:
        r = self.conn.execute("SELECT value FROM state WHERE key=?", (key,)).fetchone()
        return r["value"] if r else None

    def set_state(self, key: str, value: str) -> None:
        self.conn.execute("INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, value))
        self.conn.commit()

    # ---- items ----
    def insert_item(self, item: Item, status: str = "neu") -> int | None:
        """Speichert einen Eintrag. Gibt die neue ID zurueck oder None bei Duplikat."""
        cur = self.conn.execute(
            "INSERT OR IGNORE INTO items(source,external_id,kind,published_at,fetched_at,text,url,image_urls,status)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (item.source, item.external_id, item.kind, iso(item.published_at), iso(utcnow()),
             item.text, item.url, json.dumps(item.image_urls), status),
        )
        self.conn.commit()
        return cur.lastrowid if cur.rowcount else None

    def set_item_status(self, item_id: int, status: str) -> None:
        self.conn.execute("UPDATE items SET status=? WHERE id=?", (status, item_id))
        self.conn.commit()

    def recent_texts(self, limit: int, before_id: int | None = None) -> list[sqlite3.Row]:
        q = "SELECT id, source, published_at, text FROM items"
        args: list[Any] = []
        if before_id is not None:
            q += " WHERE id < ?"
            args.append(before_id)
        q += " ORDER BY published_at DESC LIMIT ?"
        args.append(limit)
        return list(self.conn.execute(q, args).fetchall())

    def count_items(self, source: str | None = None) -> int:
        if source:
            return self.conn.execute("SELECT COUNT(*) FROM items WHERE source=?", (source,)).fetchone()[0]
        return self.conn.execute("SELECT COUNT(*) FROM items").fetchone()[0]

    # ---- analyses ----
    def insert_analysis(self, item_id: int, prefilter: dict | None, analysis: dict | None, model: str, latency_ms: int) -> int:
        cur = self.conn.execute(
            "INSERT INTO analyses(item_id,created_at,prefilter_json,analysis_json,model,latency_ms) VALUES(?,?,?,?,?,?)",
            (item_id, iso(utcnow()), json.dumps(prefilter, ensure_ascii=False) if prefilter else None,
             json.dumps(analysis, ensure_ascii=False) if analysis else None, model, latency_ms),
        )
        self.conn.commit()
        return cur.lastrowid

    # ---- costs ----
    def add_cost(self, day: str, model: str, purpose: str, usage: dict, cost_eur: float) -> None:
        self.conn.execute(
            "INSERT INTO api_costs(created_at,day,model,purpose,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_eur)"
            " VALUES(?,?,?,?,?,?,?,?,?)",
            (iso(utcnow()), day, model, purpose, usage.get("input", 0), usage.get("output", 0),
             usage.get("cache_read", 0), usage.get("cache_write", 0), cost_eur),
        )
        self.conn.commit()

    def cost_for_day(self, day: str) -> float:
        return self.conn.execute("SELECT COALESCE(SUM(cost_eur),0) FROM api_costs WHERE day=?", (day,)).fetchone()[0]

    # ---- latency ----
    def log_latency(self, item_id: int | None, step: str, ms: int) -> None:
        self.conn.execute("INSERT INTO latency(item_id,step,ms,created_at) VALUES(?,?,?,?)", (item_id, step, ms, iso(utcnow())))
        self.conn.commit()

    # ---- signals ----
    def insert_signal(self, **kw: Any) -> int:
        kw.setdefault("created_at", iso(utcnow()))
        cols = ",".join(kw)
        cur = self.conn.execute(f"INSERT INTO signals({cols}) VALUES({','.join('?' * len(kw))})", tuple(kw.values()))
        self.conn.commit()
        return cur.lastrowid

    def mark_signal_sent(self, signal_ids: Iterable[int]) -> None:
        self.conn.executemany("UPDATE signals SET gesendet=1 WHERE id=?", [(i,) for i in signal_ids])
        self.conn.commit()

    def due_checks(self, hours_list: list[int], now: datetime) -> list[tuple[sqlite3.Row, int]]:
        out = []
        rows = self.conn.execute("SELECT * FROM signals WHERE preis_beim_signal IS NOT NULL").fetchall()
        for r in rows:
            created = parse_iso(r["created_at"])
            for h in hours_list:
                if (now - created).total_seconds() >= h * 3600:
                    done = self.conn.execute("SELECT 1 FROM signal_checks WHERE signal_id=? AND stunden=?", (r["id"], h)).fetchone()
                    if not done:
                        out.append((r, h))
        return out

    def insert_check(self, signal_id: int, hours: int, price: float | None, ret: float | None, hit: bool | None) -> None:
        self.conn.execute(
            "INSERT OR IGNORE INTO signal_checks(signal_id,stunden,checked_at,preis,rendite,treffer) VALUES(?,?,?,?,?,?)",
            (signal_id, hours, iso(utcnow()), price, ret, None if hit is None else int(hit)),
        )
        self.conn.commit()

    def hit_rate(self, art: str | None, hours: int = 24, min_n: int = 5) -> float | None:
        """Trefferquote frueherer Signale (gleiche Art der Aussage), sonst None."""
        q = ("SELECT AVG(c.treffer) AS q, COUNT(*) AS n FROM signal_checks c JOIN signals s ON s.id=c.signal_id"
             " WHERE c.stunden=? AND c.treffer IS NOT NULL")
        args: list[Any] = [hours]
        if art:
            q += " AND s.art=?"
            args.append(art)
        r = self.conn.execute(q, args).fetchone()
        if r["n"] < min_n:
            return None
        return float(r["q"])
