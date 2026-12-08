"""Datenmodelle: Eintraege aus Quellen und das Analyse-Ergebnis von Claude."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, Field, field_validator


@dataclass
class Item:
    """Ein Eintrag aus einer Quelle (Post, Erlass, Proklamation ...)."""
    source: str                 # truthsocial | whitehouse | federal_register
    external_id: str            # eindeutige ID innerhalb der Quelle
    published_at: datetime      # UTC, mit Zeitzone
    text: str
    url: str
    kind: str = "post"          # post | repost | quote | presidential_action
    image_urls: list[str] = field(default_factory=list)


# ---------- Claude: Vorfilter ----------

class Vorfilter(BaseModel):
    marktrelevant: bool
    grund: str


VORFILTER_SCHEMA = {
    "type": "object",
    "properties": {
        "marktrelevant": {"type": "boolean"},
        "grund": {"type": "string"},
    },
    "required": ["marktrelevant", "grund"],
    "additionalProperties": False,
}


# ---------- Claude: Hauptanalyse ----------

ART = Literal["meinung", "drohung", "ankuendigung_mit_termin", "umgesetzte_massnahme"]
RICHTUNG = Literal["steigt", "faellt"]
HORIZONT = Literal["stunden", "1_tag", "mehrere_tage", "wochen"]


class Instrument(BaseModel):
    name: str
    yahoo_symbol: str
    typ: Literal["aktie", "etf", "index", "rohstoff", "waehrung", "krypto", "anleihe"]
    richtung: RICHTUNG
    horizont: HORIZONT
    konfidenz: float = Field(ge=0.0, le=1.0)
    in_de_handelbar: bool
    handelbare_alternative: str

    @field_validator("yahoo_symbol")
    @classmethod
    def _strip(cls, v: str) -> str:
        return v.strip().upper() if not v.startswith("^") else v.strip()


class Analyse(BaseModel):
    themen: list[str]
    art: ART
    neu: bool
    instrumente: list[Instrument]
    hauptrisiko: str
    begruendung: str


_INSTRUMENT_SCHEMA = {
    "type": "object",
    "properties": {
        "name": {"type": "string"},
        "yahoo_symbol": {"type": "string"},
        "typ": {"type": "string", "enum": ["aktie", "etf", "index", "rohstoff", "waehrung", "krypto", "anleihe"]},
        "richtung": {"type": "string", "enum": ["steigt", "faellt"]},
        "horizont": {"type": "string", "enum": ["stunden", "1_tag", "mehrere_tage", "wochen"]},
        "konfidenz": {"type": "number"},
        "in_de_handelbar": {"type": "boolean"},
        "handelbare_alternative": {"type": "string"},
    },
    "required": ["name", "yahoo_symbol", "typ", "richtung", "horizont", "konfidenz",
                 "in_de_handelbar", "handelbare_alternative"],
    "additionalProperties": False,
}

ANALYSE_SCHEMA = {
    "type": "object",
    "properties": {
        "themen": {"type": "array", "items": {"type": "string"}},
        "art": {"type": "string", "enum": ["meinung", "drohung", "ankuendigung_mit_termin", "umgesetzte_massnahme"]},
        "neu": {"type": "boolean"},
        "instrumente": {"type": "array", "items": _INSTRUMENT_SCHEMA},
        "hauptrisiko": {"type": "string"},
        "begruendung": {"type": "string"},
    },
    "required": ["themen", "art", "neu", "instrumente", "hauptrisiko", "begruendung"],
    "additionalProperties": False,
}
