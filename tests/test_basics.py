import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from glaskugel.analysis.costs import CostGuard
from glaskugel.config import load_config
from glaskugel.db import DB
from glaskugel.market.hours import market_status
from glaskugel.models import ANALYSE_SCHEMA, Analyse
from glaskugel.signals.score import eingepreist, rendite_in_richtung, score, vorschlag
from glaskugel.sources.federal_register import parse_results
from glaskugel.sources.truthsocial import parse_feed as parse_truth
from glaskugel.sources.whitehouse import parse_feed as parse_wh

FIX = Path(__file__).parent / "fixtures"


def test_truth_feed():
    items = parse_truth((FIX / "truth_feed.xml").read_text(encoding="utf-8"))
    assert [i.external_id for i in items] == ["1001", "1002", "1003", "1004"]  # geloeschter Post fehlt
    assert items[0].published_at == datetime(2026, 12, 7, 14, 0, tzinfo=timezone.utc)
    assert "50% Zoelle" in items[0].text and "<p>" not in items[0].text
    assert items[2].image_urls == ["https://example.org/img.jpg"]
    assert items[3].kind == "repost"
    assert items[0].url.startswith("https://truthsocial.com/")


def test_whitehouse_and_federal_register():
    wh = parse_wh((FIX / "whitehouse_feed.xml").read_text(encoding="utf-8"))
    assert len(wh) == 1 and "Proclamations" in wh[0].text and wh[0].kind == "presidential_action"
    fr = parse_results(json.loads((FIX / "federal_register.json").read_text(encoding="utf-8")))
    assert fr[0].external_id == "2026-99999" and "EO 14999" in fr[0].text
    assert fr[0].published_at.date().isoformat() == "2026-12-01"


def test_db_dedupe():
    db = DB(":memory:")
    item = parse_truth((FIX / "truth_feed.xml").read_text(encoding="utf-8"))[0]
    assert db.insert_item(item) is not None
    assert db.insert_item(item) is None
    assert db.count_items("truthsocial") == 1


def test_score_and_vorschlag():
    assert score(0.8, "umgesetzte_massnahme", True, False, None) == 80.0
    assert score(0.8, "drohung", False, False, None) == 30.0
    assert score(0.8, "drohung", True, True, None) == 30.0
    assert score(0.8, "drohung", True, False, 0.7) == 72.0
    assert eingepreist("steigt", 2.5, 2.0) and not eingepreist("faellt", 2.5, 2.0)
    v = vorschlag(100.0, "steigt", 4.0, 2.0)
    assert (round(v.stop, 2), round(v.ziel, 2)) == (96.0, 108.0)
    assert round(rendite_in_richtung(100, 95, "faellt"), 6) == 5.0


def test_costs_and_limit():
    cfg = load_config()
    db = DB(":memory:")
    cg = CostGuard(db, cfg)
    u = {"input": 1_000_000, "output": 0, "cache_read": 0, "cache_write": 0}
    assert round(cg.cost_eur("claude-haiku-5-5", u), 4) == round(0.10 * cfg["kosten"]["usd_zu_eur"], 4)
    assert cg.allowed()
    db.add_cost("2000-01-01", "x", "test", u, 99.0)       # anderer Tag zaehlt nicht
    assert cg.allowed()
    from glaskugel.analysis.costs import today_berlin
    db.add_cost(today_berlin(), "x", "test", u, cg.limit_eur)
    assert not cg.allowed()


def test_schema_matches_model():
    props = set(ANALYSE_SCHEMA["properties"])
    assert props == set(Analyse.model_fields)
    assert ANALYSE_SCHEMA["additionalProperties"] is False


def test_market_status_text():
    s = market_status(datetime(2026, 12, 8, 15, 0, tzinfo=timezone.utc))  # Di 10:00 New York
    assert "US-Börse: offen" in s and "Tradegate/LS: offen" in s


def test_netsetup_noop_outside_windows(tmp_path, monkeypatch):
    import sys
    from glaskugel import netsetup
    monkeypatch.delenv("CURL_CA_BUNDLE", raising=False)
    monkeypatch.setattr(sys, "platform", "linux")
    netsetup.prepare(tmp_path)
    assert "CURL_CA_BUNDLE" not in __import__("os").environ
    assert netsetup.ssl_context() is not None
