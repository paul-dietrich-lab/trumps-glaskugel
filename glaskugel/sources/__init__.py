"""Quellen als Plugins. Neue Quelle: Klasse mit name, interval und async fetch() -> list[Item]."""
from __future__ import annotations

from typing import Any

from .base import Source
from .federal_register import FederalRegisterSource
from .truthsocial import TruthSocialSource
from .whitehouse import WhiteHouseSource

REGISTRY: dict[str, type[Source]] = {
    "truthsocial": TruthSocialSource,
    "whitehouse": WhiteHouseSource,
    "federal_register": FederalRegisterSource,
}


def build_sources(cfg: dict[str, Any]) -> list[Source]:
    out = []
    for name, scfg in (cfg.get("quellen") or {}).items():
        if scfg.get("aktiv") and name in REGISTRY:
            out.append(REGISTRY[name](scfg))
    return out
