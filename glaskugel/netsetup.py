"""HTTPS-Einrichtung fuer Windows-PCs mit Virenscanner, der HTTPS prueft (z. B. Avast Web Shield).

Solche Scanner ersetzen Zertifikate durch ein eigenes Stammzertifikat, dem Windows vertraut,
Pythons Standardliste (certifi) aber nicht. Loesung:
- httpx (Quellen, Telegram): Windows-Zertifikatsspeicher ueber truststore verwenden.
- yfinance (curl_cffi): eine CA-Datei aus certifi + Windows-Stammzertifikaten bauen und per
  CURL_CA_BUNDLE bekannt machen.
"""
from __future__ import annotations

import logging
import os
import ssl
import sys
from pathlib import Path

log = logging.getLogger(__name__)


def ssl_context() -> ssl.SSLContext | bool:
    """SSL-Kontext fuer httpx: Betriebssystem-Zertifikate, falls truststore verfuegbar."""
    try:
        import truststore
        return truststore.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    except Exception:  # truststore fehlt oder Plattform nicht unterstuetzt
        return True


def _windows_roots_pem() -> list[str]:
    pems: list[str] = []
    for store in ("ROOT", "CA"):
        try:
            for cert, enc, _trust in ssl.enum_certificates(store):  # type: ignore[attr-defined]
                if enc == "x509_asn":
                    pems.append(ssl.DER_cert_to_PEM_cert(cert))
        except Exception as e:
            log.warning("Windows-Zertifikate (%s) nicht lesbar: %s", store, type(e).__name__)
    return pems


def prepare(data_dir: Path) -> None:
    """Beim Start einmal aufrufen. Auf anderen Systemen als Windows passiert nichts."""
    if sys.platform != "win32" or os.environ.get("CURL_CA_BUNDLE"):
        return
    try:
        import certifi
        bundle = data_dir / "ca-bundle.pem"
        data_dir.mkdir(parents=True, exist_ok=True)
        text = Path(certifi.where()).read_text(encoding="ascii", errors="ignore")
        text += "\n" + "\n".join(_windows_roots_pem())
        bundle.write_text(text, encoding="ascii", errors="ignore")
        os.environ["CURL_CA_BUNDLE"] = str(bundle)
    except Exception as e:
        log.warning("CA-Datei konnte nicht erstellt werden: %s", type(e).__name__)
