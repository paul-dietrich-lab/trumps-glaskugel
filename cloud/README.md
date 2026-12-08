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

## Im Alltag

- **Statusseite:** die Adresse, die `wrangler deploy` anzeigt (`https://glaskugel.<name>.workers.dev`). Zeigt nur Zahlen: letzter Lauf, Kosten heute, Signale.
- **Tagesbilanz:** jeden Abend um 22 Uhr auf Telegram (abschalten: `TAGESBILANZ = "nein"` in `wrangler.toml`, dann neu `npx wrangler deploy`).
- **Einstellungen** (Mindest-Score, Tageslimit, Modelle …) stehen unter `[vars]` in `wrangler.toml`. Nach einer Änderung `npx wrangler deploy`.
- **Logs:** Cloudflare-Dashboard → Workers → glaskugel → Logs.

**Wichtig:** Die PC-Version (`start.bat`) nicht gleichzeitig im Dauerbetrieb laufen lassen, sonst kommen Signale doppelt.
Der PC bleibt für Backtest und Auswertungen da.

## Grenzen

- Kurse kommen von Yahoo (inoffiziell). Wenn Yahoo Cloudflare blockt, kommt das Signal trotzdem, nur ohne Kurs und ohne „schon eingepreist“-Prüfung.
- Posts, die beim ersten Sehen älter als 6 Stunden sind (Weißes Haus: 2 Tage), werden nur gespeichert.
- Fällt eine Quelle über 3 Stunden aus, kommt einmal am Tag eine Warnung.

## Für Entwickler

`npm test` (Tests ohne Netz und ohne Kosten), `npm run check` (Typprüfung).
