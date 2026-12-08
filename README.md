# Trumps Glaskugel 🔮

Privates Tool, das öffentliche Aussagen von Donald Trump laufend einsammelt, mit Claude auf mögliche
Kurswirkungen prüft und dir begründete Signale per Telegram schickt.

**Wichtig:** Das Tool liefert Signale mit Unsicherheit, keine Garantien und keine Anlageberatung.
Ob es überhaupt einen Vorteil gibt, soll erst der Backtest (Phase 2) und das Paper-Trading (Phase 3) zeigen.

## Was Phase 1 kann

| Baustein | Was passiert |
|---|---|
| Erfassung | Truth Social über das Archiv trumpstruth.org (alle 2 Min.), Weißes Haus „Presidential Actions“ und Federal Register (alle 15 Min.). Alles landet mit Zeitstempel in `data/glaskugel.sqlite`, Duplikate werden erkannt. |
| Vorfilter | Claude Haiku 5.5 entscheidet: marktrelevant oder nicht. Kostet fast nichts. |
| Analyse | Nur relevante Einträge prüft Claude Sonnet 5.5: Themen, Art der Aussage, neu oder Wiederholung, betroffene Werte mit Richtung, Zeithorizont, Konfidenz, Hauptrisiko, Begründung. Bilder in Posts werden mit ausgewertet. Lehnt Sonnet eine Bewertung ab, springt automatisch ein anderes Claude-Modell ein. |
| Markt-Check | Aktuelle Kurse über yfinance, Bewegung seit dem Post, Markierung „schon eingepreist“. |
| Signal | Score 0–100 aus Konfidenz, Art der Aussage, Neuigkeit, Kursbewegung und (später) Trefferquote. Ab `min_score` kommt eine Telegram-Nachricht mit Einstieg, Stop-Loss und Ziel. |
| Nachbewertung | Jedes Signal wird nach 1 Std., 1 Tag und 5 Tagen automatisch geprüft (Grundlage für die Trefferquote). |
| Kostenbremse | Höchstens `tageslimit_eur` (Standard 0,15 €) pro Tag für Claude. Danach wird nur noch gesammelt. |

## Dauerbetrieb ohne PC (Cloud)

Damit Signale auch kommen, wenn der PC aus ist, läuft der Alarm-Teil zusätzlich als kostenloser
Cloudflare Worker. Einrichtung und Bedienung: [cloud/README.md](cloud/README.md).
Läuft die Cloud-Version, die PC-Version nicht gleichzeitig dauerhaft starten (sonst doppelte Signale).

## Einrichtung (einmalig, Windows)

1. **Python 3.13** installieren (falls noch nicht da): in PowerShell
   `winget install -e --id Python.Python.3.13 --scope user`
2. Im Ordner doppelt auf **`einrichten.bat`** klicken. Das legt eine eigene Umgebung `.venv` an und
   installiert die Pakete.
3. Die Datei **`.env`** muss deine Schlüssel enthalten (Vorlage: `.env.example`):
   `ANTHROPIC_API_KEY`, `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`. Diese Datei niemals teilen.

## Benutzen

Doppelklick auf **`start.bat`** startet das Tool. Das Fenster offen lassen, solange es laufen soll.
Für den Dauerbetrieb gibt es **`dauerbetrieb.bat`**: startet nach einem Absturz automatisch neu und wird
über eine Verknüpfung im Windows-Autostart bei jeder Anmeldung minimiert gestartet. Es läuft immer nur eine Glaskugel gleichzeitig.
Der Laptop darf dafür nicht in den Standby gehen.
Beim allerersten Start werden vorhandene alte Posts nur gespeichert, nicht analysiert.

Zusätzliche Befehle (in der Eingabeaufforderung im Ordner):

```
start.bat --quellen-test     alle Quellen einmal abrufen, nichts analysieren
start.bat --test-telegram    Testnachricht an Telegram
start.bat --probelauf 3      die letzten 3 Truth-Social-Posts analysieren (kostet ein paar Cent)
start.bat --kosten           heutige Claude-Kosten anzeigen
```

## Einstellungen

- `config/config.yaml`: Intervalle, Modelle, Tageslimit, Mindest-Score, Stop-Loss usw.
- `config/mapping.yaml`: Thema → typische Werte. Kannst du jederzeit ergänzen.

## Grenzen, ehrlich gesagt

- Profi-Firmen bekommen Trumps Posts über einen Bezahl-Feed in Millisekunden. Das Tool setzt deshalb auf
  Stunden bis Tage, nicht auf Sekunden.
- trumpstruth.org ist ein Archiv eines Dritten. Wie schnell es neue Posts zeigt, wird in der Tabelle
  `latency` mitgeschrieben.
- yfinance ist kostenlos, aber inoffiziell und kann ausfallen. Minutendaten gibt es nur für wenige Wochen rückwirkend.
- US-ETFs (z. B. SPY) sind für Privatanleger in Deutschland meist nicht kaufbar. Das Tool nennt dann eine
  handelbare Alternative.

## Aufbau

```
glaskugel/
  sources/    Quellen (Truth Social, Weißes Haus, Federal Register) – weitere als Plugin ergänzbar
  analysis/   Claude-Vorfilter, Hauptanalyse, Prompts, Kostenbremse
  market/     Kurse (yfinance) und Handelszeiten
  signals/    Score, Einstieg/Stop/Ziel
  notify/     Telegram
  pipeline.py Ablauf pro Eintrag
  main.py     Startpunkt und Dauerschleife
tests/        Tests mit erfundenen Beispiel-Posts (python -m pytest)
```

Geplant: Phase 2 Backtest und Dashboard, Phase 3 Paper-Trading, Phase 4 optional Live-Stufe.
