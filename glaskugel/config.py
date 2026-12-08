"""Laedt .env (Schluessel) und config/config.yaml (Einstellungen)."""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import yaml
from dotenv import load_dotenv

ROOT = Path(__file__).resolve().parent.parent


@dataclass
class Secrets:
    anthropic_api_key: str
    telegram_bot_token: str
    telegram_chat_id: str


def load_secrets(env_path: Path | None = None) -> Secrets:
    load_dotenv(env_path or ROOT / ".env", override=False, encoding="utf-8-sig")
    return Secrets(
        anthropic_api_key=os.environ.get("ANTHROPIC_API_KEY", "").strip(),
        telegram_bot_token=os.environ.get("TELEGRAM_BOT_TOKEN", "").strip(),
        telegram_chat_id=os.environ.get("TELEGRAM_CHAT_ID", "").strip(),
    )


def load_config(path: Path | None = None) -> dict[str, Any]:
    with open(path or ROOT / "config" / "config.yaml", encoding="utf-8") as f:
        return yaml.safe_load(f)


def load_mapping(cfg: dict[str, Any]) -> dict[str, Any]:
    p = ROOT / cfg["analyse"]["mapping_datei"]
    with open(p, encoding="utf-8") as f:
        return yaml.safe_load(f) or {}


def resolve(path_str: str) -> Path:
    p = Path(path_str)
    return p if p.is_absolute() else ROOT / p
