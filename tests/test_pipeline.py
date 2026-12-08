"""Ende-zu-Ende-Test mit erfundenen Posts und einem Schein-Claude (kein Netz, keine Kosten)."""
import asyncio
import json
from pathlib import Path
from types import SimpleNamespace

from glaskugel.analysis.analyzer import Analyzer
from glaskugel.analysis.costs import CostGuard
from glaskugel.config import load_config, load_mapping
from glaskugel.db import DB
from glaskugel.market.quotes import Quote
from glaskugel.pipeline import Pipeline
from glaskugel.sources.truthsocial import parse_feed

FIX = Path(__file__).parent / "fixtures"

ANALYSEN = {
    "1001": {"themen": ["Zoelle", "Chips"], "art": "drohung", "neu": True, "instrumente": [
        {"name": "NVIDIA", "yahoo_symbol": "NVDA", "typ": "aktie", "richtung": "faellt", "horizont": "1_tag",
         "konfidenz": 0.8, "in_de_handelbar": True, "handelbare_alternative": ""}],
        "hauptrisiko": "Drohungen werden oft zurueckgenommen.", "begruendung": "Test."},
    "1002": {"themen": ["Zoelle", "Chips"], "art": "umgesetzte_massnahme", "neu": True, "instrumente": [
        {"name": "Halbleiter-ETF", "yahoo_symbol": "SMH", "typ": "etf", "richtung": "steigt", "horizont": "1_tag",
         "konfidenz": 0.75, "in_de_handelbar": False, "handelbare_alternative": "VanEck Semiconductor UCITS ETF (VVSM.DE)"}],
        "hauptrisiko": "Schon eingepreist.", "begruendung": "Test."},
    "1003": {"themen": ["Firma Y"], "art": "meinung", "neu": True, "instrumente": [
        {"name": "Firma Y", "yahoo_symbol": "YYY", "typ": "aktie", "richtung": "steigt", "horizont": "stunden",
         "konfidenz": 0.6, "in_de_handelbar": True, "handelbare_alternative": ""}],
        "hauptrisiko": "Lob allein bewegt selten nachhaltig.", "begruendung": "Test."},
}


def resp(obj, model):
    return SimpleNamespace(content=[SimpleNamespace(type="text", text=json.dumps(obj))], stop_reason="end_turn",
                           model=model, usage=SimpleNamespace(input_tokens=1000, output_tokens=200,
                                                              cache_read_input_tokens=0, cache_creation_input_tokens=0))


class FakeClient:
    def __init__(self):
        self.calls = []
        outer = self

        class Msgs:
            async def create(self, **kw):
                outer.calls.append(("vorfilter", kw))
                text = kw["messages"][0]["content"]
                relevant = "Football" not in text
                return resp({"marktrelevant": relevant, "grund": "test"}, kw["model"])

        class BetaMsgs:
            async def create(self, **kw):
                outer.calls.append(("analyse", kw))
                block = kw["messages"][0]["content"][-1]["text"]
                pid = next(k for k in ANALYSEN if f"/statuses/{k}" in block or f"@realDonaldTrump/{k}" in block)
                return resp(ANALYSEN[pid], kw["model"])

        self.messages = Msgs()
        self.beta = SimpleNamespace(messages=BetaMsgs())


class FakeQuotes:
    def quote(self, symbol, t):
        return Quote(symbol, 100.0, 99.0 if symbol == "NVDA" else 100.5)

    def price_now(self, symbol):
        return 101.0


class FakeTelegram:
    def __init__(self):
        self.sent = []

    async def send(self, text):
        self.sent.append(text)
        return True


def test_pipeline_end_to_end():
    cfg = load_config()
    db = DB(":memory:")
    costs = CostGuard(db, cfg)
    client = FakeClient()
    tg = FakeTelegram()
    pipe = Pipeline(db, Analyzer(client, db, costs, cfg, load_mapping(cfg)), FakeQuotes(), tg, costs, cfg)
    results = {}
    for item in parse_feed((FIX / "truth_feed.xml").read_text(encoding="utf-8")):
        iid = db.insert_item(item)
        results[item.external_id] = asyncio.run(pipe.process(item, iid))

    assert results["1004"] == "irrelevant"          # Glueckwunsch-Post
    assert results["1001"] == "signal"              # Drohung, Konfidenz 0.8 -> Score 60
    assert results["1002"] == "signal"              # umgesetzt, 0.75 -> 75
    assert results["1003"] == "unter_schwelle"      # Meinung, 0.6 -> 30
    assert len(tg.sent) == 2
    assert "NVDA" in tg.sent[0] and "Hauptrisiko" in tg.sent[0]
    assert "VVSM.DE" in tg.sent[1]                  # handelbare Alternative fuer US-ETF
    # Bild-Post: Bild wurde an die Analyse uebergeben
    img_calls = [kw for name, kw in client.calls if name == "analyse"
                 and kw["messages"][0]["content"][0].get("type") == "image"]
    assert len(img_calls) == 1
    # Sonnet-Aufrufe nutzen Ausweichmodell und strukturierte Ausgabe
    a = next(kw for name, kw in client.calls if name == "analyse")
    assert a["fallbacks"] == "default" and a["output_config"]["format"]["type"] == "json_schema"
    assert costs.spent_today() > 0

    # Nachbewertung: noch nichts faellig
    assert pipe.nachbewertung() == 0


def test_limit_stops_analysis():
    cfg = load_config()
    cfg["kosten"]["tageslimit_eur"] = 0.0
    db = DB(":memory:")
    costs = CostGuard(db, cfg)
    tg = FakeTelegram()
    pipe = Pipeline(db, Analyzer(FakeClient(), db, costs, cfg, load_mapping(cfg)), FakeQuotes(), tg, costs, cfg)
    item = parse_feed((FIX / "truth_feed.xml").read_text(encoding="utf-8"))[0]
    assert asyncio.run(pipe.process(item, db.insert_item(item))) == "limit"
    assert len(tg.sent) == 1 and "Tageslimit" in tg.sent[0]
