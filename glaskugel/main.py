"""Startpunkt: python -m glaskugel  (Hilfe: python -m glaskugel --help)"""
from __future__ import annotations

import argparse
import asyncio
import logging
import socket
import sys
import time
from logging.handlers import RotatingFileHandler

import anthropic

from .analysis.analyzer import Analyzer
from .analysis.costs import CostGuard, today_berlin
from .config import load_config, load_mapping, load_secrets, resolve
from .db import DB
from .netsetup import prepare as prepare_network
from .market.quotes import QuoteProvider
from .notify.telegram import Telegram
from .pipeline import Pipeline
from .sources import build_sources

log = logging.getLogger("glaskugel")


def setup_logging(cfg) -> None:
    path = resolve(cfg["log_datei"])
    path.parent.mkdir(parents=True, exist_ok=True)
    fmt = logging.Formatter("%(asctime)s %(levelname)s %(name)s: %(message)s")
    fh = RotatingFileHandler(path, maxBytes=2_000_000, backupCount=3, encoding="utf-8")
    fh.setFormatter(fmt)
    sh = logging.StreamHandler(sys.stdout)
    sh.setFormatter(fmt)
    root = logging.getLogger()
    root.setLevel(logging.INFO)
    root.handlers[:] = [fh, sh]
    for noisy in ("httpx", "httpcore", "httpx2", "httpcore2", "anthropic", "yfinance", "peewee", "urllib3", "curl_cffi"):
        logging.getLogger(noisy).setLevel(logging.WARNING)


_LOCK: socket.socket | None = None


def single_instance(port: int = 47613) -> bool:
    """Verhindert, dass die Dauerschleife zweimal gleichzeitig laeuft."""
    global _LOCK
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        s.bind(("127.0.0.1", port))
    except OSError:
        s.close()
        return False
    _LOCK = s
    return True


def build(cfg):
    secrets = load_secrets()
    if not secrets.anthropic_api_key:
        sys.exit("ANTHROPIC_API_KEY fehlt in der Datei .env")
    db = DB(resolve(cfg["datenbank"]))
    costs = CostGuard(db, cfg)
    client = anthropic.AsyncAnthropic(api_key=secrets.anthropic_api_key, max_retries=3)
    analyzer = Analyzer(client, db, costs, cfg, load_mapping(cfg))
    tg = Telegram(secrets.telegram_bot_token, secrets.telegram_chat_id)
    return db, Pipeline(db, analyzer, QuoteProvider(), tg, costs, cfg)


async def poll_source(src, db: DB, pipe: Pipeline, cfg, analyse_neue: bool = True) -> int:
    t0 = time.monotonic()
    items = await src.fetch()
    db.log_latency(None, f"abruf_{src.name}", int((time.monotonic() - t0) * 1000))
    erster_lauf = db.get_state(f"init_{src.name}") is None
    neu = 0
    for item in sorted(items, key=lambda i: i.published_at):
        nur_speichern = (erster_lauf and not cfg.get("alte_eintraege_beim_start_analysieren")) or not analyse_neue
        item_id = db.insert_item(item, status="uebersprungen" if nur_speichern else "neu")
        if item_id is None:
            continue  # schon bekannt
        neu += 1
        if not nur_speichern:
            ergebnis = await pipe.process(item, item_id)
            log.info("[%s] Eintrag %s -> %s", src.name, item_id, ergebnis)
    if erster_lauf:
        db.set_state(f"init_{src.name}", "1")
        log.info("[%s] Erster Start: %s vorhandene Eintraege gespeichert (nicht analysiert)", src.name, neu)
    return neu


async def run_forever(cfg) -> None:
    db, pipe = build(cfg)
    sources = build_sources(cfg)
    next_due = {s.name: 0.0 for s in sources}
    next_check = 0.0
    log.info("Glaskugel gestartet. Quellen: %s. Kosten heute: %.3f EUR",
             ", ".join(s.name for s in sources), pipe.costs.spent_today())
    while True:
        now = time.monotonic()
        for s in sources:
            if now >= next_due[s.name]:
                next_due[s.name] = now + s.interval
                try:
                    await poll_source(s, db, pipe, cfg)
                except Exception as e:
                    log.warning("[%s] Abruf fehlgeschlagen: %s", s.name, type(e).__name__)
        if now >= next_check:
            next_check = now + 900
            try:
                n = await asyncio.to_thread(pipe.nachbewertung)
                if n:
                    log.info("Nachbewertung: %s Pruefungen gespeichert", n)
            except Exception as e:
                log.warning("Nachbewertung fehlgeschlagen: %s", type(e).__name__)
        await asyncio.sleep(10)


async def analyse_latest(cfg, n: int) -> None:
    """Probelauf: die letzten n Truth-Social-Posts analysieren (auch wenn schon gespeichert)."""
    from .sources.truthsocial import TruthSocialSource
    db, pipe = build(cfg)
    src = TruthSocialSource(cfg["quellen"]["truthsocial"])
    items = sorted(await src.fetch(), key=lambda i: i.published_at)[-n:]
    for item in items:
        item_id = db.insert_item(item) or db.conn.execute(
            "SELECT id FROM items WHERE source=? AND external_id=?", (item.source, item.external_id)).fetchone()[0]
        ergebnis = await pipe.process(item, item_id)
        print(f"{item.published_at:%d.%m. %H:%M} UTC | {ergebnis:16} | {' '.join(item.text.split())[:90]}")
    print(f"Kosten heute: {pipe.costs.spent_today():.4f} EUR (Limit {pipe.costs.limit_eur:.2f} EUR)")


def main() -> None:
    p = argparse.ArgumentParser(prog="glaskugel", description="Trumps Glaskugel")
    p.add_argument("--test-telegram", action="store_true", help="Testnachricht an Telegram senden")
    p.add_argument("--quellen-test", action="store_true", help="Alle Quellen einmal abrufen, nichts analysieren")
    p.add_argument("--probelauf", type=int, metavar="N", help="Die letzten N Truth-Social-Posts analysieren")
    p.add_argument("--kosten", action="store_true", help="Heutige API-Kosten anzeigen")
    a = p.parse_args()
    cfg = load_config()
    setup_logging(cfg)
    prepare_network(resolve(cfg["datenbank"]).parent)

    if a.test_telegram:
        s = load_secrets()
        ok = asyncio.run(Telegram(s.telegram_bot_token, s.telegram_chat_id).send("🔮 Testnachricht von deiner Glaskugel."))
        print("Telegram:", "ok" if ok else "fehlgeschlagen")
    elif a.quellen_test:
        async def _t():
            for s in build_sources(cfg):
                try:
                    items = await s.fetch()
                    neueste = max(items, key=lambda i: i.published_at) if items else None
                    print(f"{s.name:18} {len(items):3} Eintraege, neuester: "
                          f"{neueste.published_at:%d.%m.%Y %H:%M} UTC" if neueste else f"{s.name}: leer")
                except Exception as e:
                    print(f"{s.name:18} FEHLER {type(e).__name__}: {e}")
        asyncio.run(_t())
    elif a.probelauf:
        asyncio.run(analyse_latest(cfg, a.probelauf))
    elif a.kosten:
        db = DB(resolve(cfg["datenbank"]))
        print(f"Kosten heute ({today_berlin()}): {db.cost_for_day(today_berlin()):.4f} EUR")
    else:
        if not single_instance():
            print("Die Glaskugel laeuft bereits (z. B. im Autostart). Nichts zu tun.")
            sys.exit(3)
        try:
            asyncio.run(run_forever(cfg))
        except KeyboardInterrupt:
            print("Beendet.")


if __name__ == "__main__":
    main()
