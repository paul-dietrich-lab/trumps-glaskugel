# Glaskugel in der Cloud (Cloudflare, kostenlos)

Dieser Teil läuft auf Cloudflare und schickt dir Telegram-Signale, **auch wenn dein PC aus ist**.
Alle 2 Minuten prüft er Truth Social, alle 10 Minuten das Weiße Haus und das Federal Register.

Kosten: Cloudflare kostenlos (Free-Plan). Claude höchstens 0,15 € pro Tag (`TAGESLIMIT_EUR`).

So wird analysiert: Claude Haiku prüft jeden neuen Eintrag (Bruchteil eines Cents) und schätzt die betroffenen Werte.
Nur wenn daraus ein Signal werden könnte (möglicher Score ab `SONNET_AB_SCORE`, Standard 40), prüft Claude Sonnet
genau nach (etwa 2 Cent). Signale kommen nur aus der Sonnet-Analyse.

## Einmal einrichten (auf dem PC, im Ordner `cloud`)

1. Node.js LTS installieren (nodejs.org), dann `npm install`
2. `npx wrangler login` und im Browser bei Cloudflare bestätigen
3. `npx wrangler d1 create glaskugel` und die angezeigte `database_id` in `wrangler.toml` eintragen
4. `npm run schema` (legt die Tabellen an)
5. `npm run secrets` (lädt die drei Schlüssel aus der `.env` eine Ebene höher hoch, ohne sie anzuzeigen)
6. `npx wrangler deploy`

Nach höchstens 2 Minuten kommt auf Telegram: „Glaskugel läuft jetzt in der Cloud“.

## Automatisch hochladen (eingerichtet am 08.12.2026)

Cloudflare Workers Builds ist mit dem GitHub-Repo verbunden: Branch `main`, Stammverzeichnis `/cloud`,
Build-Befehl `npm test`, Deploy-Befehl `npx wrangler deploy`, Vorschauversionen aus.
Jeder Push auf `main` lädt den neuen Stand hoch, aber nur wenn alle Tests bestehen. Der PC muss dafür nicht an sein.
Ablauf und Fehler: Cloudflare-Dashboard → Workers & Pages → glaskugel → Bereitstellungen.

## Im Alltag

- **Dashboard:** `https://glaskugel.<name>.workers.dev/dashboard` (fürs Handy): Status, Kosten heute und im Monat, Papier-Bilanz, letzte Beobachtungen mit Notizen und Ergebnissen, letzte Einträge mit Haikus Einschätzung, Quellen, Backtest-Zusammenfassung. Ohne Skripte, nicht für Suchmaschinen, zeigt keine Schlüssel und keine persönlichen Daten.
- **Statusseite:** die Adresse, die `wrangler deploy` anzeigt (`https://glaskugel.<name>.workers.dev`). Zeigt nur Zahlen: letzter Lauf, Kosten heute, Signale.
- **Tagesbilanz:** jeden Abend um 22 Uhr auf Telegram (abschalten: `TAGESBILANZ = "nein"` in `wrangler.toml`, dann auf `main` pushen).
- **Modus:** `MODUS = "beobachten"` (seit 09.12.2026, nach dem Backtest): Telegram meldet nur Beobachtungen ohne Einstieg, Stop und Ziel. Jeder gemeldete Wert wird als Papier-Trade nach 1 Std., 1 Tag und 5 Tagen geprüft, die Tagesbilanz zeigt die Papier-Bilanz. Mit `MODUS = "signal"` kommen wieder Kaufvorschläge.
- **Einstellungen** (Mindest-Score, Tageslimit, Modelle …) stehen unter `[vars]` in `wrangler.toml`. Nach einer Änderung auf `main` pushen (lädt automatisch hoch).
- **Logs:** Cloudflare-Dashboard → Workers → glaskugel → Logs.

**Wichtig:** Die PC-Version (`start.bat`) nicht gleichzeitig im Dauerbetrieb laufen lassen, sonst kommen Signale doppelt.
Der PC bleibt für Backtest und Auswertungen da.

## Grenzen

- Kurse kommen von Yahoo (inoffiziell). Wenn Yahoo Cloudflare blockt, kommt das Signal trotzdem, nur ohne Kurs und ohne „schon eingepreist“-Prüfung.
- Posts, die beim ersten Sehen älter als 6 Stunden sind (Weißes Haus: 2 Tage), werden nur gespeichert.
- Fällt eine Quelle über 3 Stunden aus, kommt einmal am Tag eine Warnung.

## Backtest (auf dem PC)

Prüft mit alten Posts, ob die Signale etwas taugen. Gleiche Prompts und Regeln wie live, aber im Batch zum halben Preis.
Nur Posts nach dem Wissensstand der Modelle (ab Juli 2026), damit Claude die Kursreaktion nicht schon kennt.
Harte Kostengrenze: 8 € insgesamt.

```
npm run backtest -- laden --von 2026-07-01 --bis 2026-12-01
npm run backtest -- haiku          (zeigt nur die Kosten-Schätzung)
npm run backtest -- haiku --ja     (startet, wartet bis zu 90 Minuten)
npm run backtest -- sonnet --ja
npm run backtest -- kurse
npm run backtest -- auswertung     (Bericht in .backtest/bericht.md)
```

Einstieg zum Schlusskurs der Stunde, in der das Signal angekommen wäre (realistisch für manuelles Ordern).
Ausgewertet werden Trefferquote mit 95-%-Bereich, Rendite gegenüber dem S&P 500 und eine einfache Kauf-Strategie mit Gebühren.

## Für Entwickler

`npm test` (Tests ohne Netz und ohne Kosten), `npm run check` (Typprüfung).
