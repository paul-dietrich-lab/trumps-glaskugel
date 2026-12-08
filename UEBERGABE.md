# Übergabe Trumps Glaskugel

Stand: Dienstag, 08.12.2026, 20:20 Uhr (Abendsitzung). Nächste Sitzung: morgen ab 20 Uhr.

## Was jetzt läuft

- **Cloud-Version (Cloudflare, kostenlos)** läuft rund um die Uhr, auch wenn der PC aus ist.
  - Statusseite fürs Handy: https://glaskugel.glaskugel-cloud.workers.dev (Kurs-Check: `/kurs-test`)
  - Alle 2 Minuten Truth Social, alle 10 Minuten Weißes Haus und Federal Register
  - Haiku prüft jeden neuen Post (etwa 0,07 Cent), Sonnet nur bei möglichem Signal (etwa 2,4 Cent), Telegram ab Score 60
  - Nachbewertung nach 1 Std., 1 Tag, 5 Tagen; Tagesbilanz 22 Uhr; Tageslimit Claude 0,15 €
- **Heute (08.12.) bis 20 Uhr:** 14 echte Posts, 12 nicht marktrelevant, 1 marktrelevant ohne Signal-Chance (Lob für Nvidia, Haiku-Konfidenz 0,45), kein Signal. Claude-Kosten echter Betrieb: etwa 1 Cent (plus 4,7 Cent für zwei Tests).
- **Rechenzeit:** Mittelwert 6 bis 12 ms, Spitzen bis 42 ms pro Lauf. Cloudflare hat alle Läufe als erfolgreich gewertet, keine Abbrüche.

## Heute Abend erledigt

1. Fehler gefunden: Ein Post mit Bild (Truth-Social-Bildserver) landete auf "fehler", weil Claude das Bild nicht laden konnte. Jetzt wird automatisch ohne Bild wiederholt, und ein Fehler wird nicht mehr im selben Lauf erneut versucht. **Noch nicht hochgeladen** (PC war aus), liegt auf GitHub.
2. **Backtest gebaut** (`cloud/backtest/`): gleiche Prompts und Regeln wie live, im Batch zum halben Preis, nur Posts ab Juli 2026 (Wissensstand der Modelle: Juni 2026), Kostenschätzung vor dem Start, harte Grenze 8 €. Auswertung mit Trefferquote und 95-%-Bereich, Vergleich mit S&P 500, Kauf-Strategie mit Gebühren, Haiku allein gegen Sonnet. 33 Tests grün.
3. Geschätzte Backtest-Kosten Juli bis November: etwa 3,5 bis 5 € (rund 3.800 Posts).

## Wo was liegt

- GitHub: `paul-dietrich-lab/trumps-glaskugel`, `cloud/` = Cloud-Version und Backtest, Rest = alte PC-Version (Python)
- PC: `C:\Users\padij\Desktop\Trumps Glaskugel` (kein Git), Schlüssel nur in `.env`
- Node 22 aus dem Pinokio-Ordner, Wrangler ist angemeldet
- Hochladen: im Ordner `cloud` → `npm test`, dann `npx wrangler deploy`

## Nächste Schritte (wenn der PC an ist)

1. Neuesten Stand von GitHub auf den PC kopieren, `npm install`, `npm test`, `npx wrangler deploy` (Bild-Korrektur live)
2. Backtest: `npm run backtest -- laden --von 2026-07-01 --bis 2026-12-01`, dann `haiku` (Schätzung), `haiku --ja`, `sonnet --ja`, `kurse`, `auswertung`
3. Ergebnis ehrlich bewerten und mit Paul besprechen; danach Dashboard

## Offene Punkte

- Automatisches Hochladen über GitHub (Cloudflare Workers Builds), damit der PC dafür nicht mehr an sein muss. Braucht einmal Pauls Klick zum Verbinden von GitHub in Cloudflare.
- Federal Register: neuester Eintrag 02.12., Weißes Haus 05.12. Beobachten, ob neue Erlasse ankommen.
- Dashboard: Schutz überlegen (die workers.dev-Adresse ist öffentlich, dort nur Zahlen zeigen oder Zugang schützen).
- Alte Python-Version: nur noch für Notfälle, nicht gleichzeitig dauerhaft laufen lassen.

## Fragen an Paul

1. Kannst du morgen den PC für etwa 2 Stunden anlassen? Dann lade ich die Korrektur hoch und lasse den Backtest laufen.
2. Soll ich das automatische Hochladen über GitHub einrichten? Du müsstest dafür einmal in Cloudflare GitHub verbinden.
3. Backtest-Zeitraum Juli bis November 2026 (etwa 3,5 bis 5 €) ok?
4. Tagesbilanz um 22 Uhr so lassen?
5. Mindest-Score 60 so lassen, oder weniger, dafür sicherere Signale (70)?
