# Übergabe Trumps Glaskugel

Stand: Dienstag, 08.12.2026, 23:45 Uhr (Nachtsitzung). Nächste Sitzung: Mittwoch ab 20 Uhr.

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

## Nachtsitzung 08.12. (23 Uhr)

1. **Automatisches Hochladen eingerichtet:** Cloudflare Workers Builds ist mit GitHub verbunden (nur Repo trumps-glaskugel, Branch `main`, Pfad `/cloud`, vor dem Hochladen `npm test`, Vorschauversionen aus). Jeder Push auf `main` geht nach bestandenen Tests live. Der erste automatische Build startet mit dem nächsten Push.
2. **Backtest auf dem PC:** `npm install` ok, 33 Tests grün. 4.075 Truth-Social-Posts vom 01.07. bis 01.12. geladen (trumpstruth.org hat zwischendurch mit HTTP 429 gebremst, Rest mit Pausen nachgeladen; Woche 28.10.–03.11. war bei 499 abgeschnitten und wurde tageweise nachgeladen, 664 Posts).
3. **Kostenschätzung:** Haiku 1,43 € (sicher), Sonnet etwa 4,90 € (geschätzt 10 % der Posts), zusammen 6,32 €. Das liegt über den angepeilten 5 €, deshalb wurde noch nichts Kostenpflichtiges gestartet. Vorschlag an Paul: erst Haiku, dann mit der echten Zahl über Sonnet entscheiden.

## Wo was liegt

- GitHub: `paul-dietrich-lab/trumps-glaskugel`, `cloud/` = Cloud-Version und Backtest, Rest = alte PC-Version (Python)
- PC: `C:\Users\padij\Desktop\Trumps Glaskugel` (kein Git), Schlüssel nur in `.env`
- Node 22 aus dem Pinokio-Ordner, Wrangler ist angemeldet
- Hochladen: automatisch per Push auf `main` (Cloudflare Workers Builds). Notfalls vom PC: im Ordner `cloud` → `npm test`, dann `npx wrangler deploy`

## Nächste Schritte (wenn der PC an ist)

1. Bild-Korrektur live bringen (sobald Paul "Deploy ok" schreibt): per Push auf `main` oder vom PC
2. Backtest (Posts sind geladen): `haiku --ja` (ca. 1,43 €), dann `sonnet` (echte Schätzung) → Paul fragen → `sonnet --ja`, `kurse`, `auswertung`. Abgebrochen? `npm run backtest -- weiter`
3. Ergebnis ehrlich bewerten und mit Paul besprechen; danach Dashboard

## Offene Punkte

- Ersten automatischen Build beobachten (Bereitstellungen im Cloudflare-Dashboard).
- Federal Register: neuester Eintrag 02.12., Weißes Haus 05.12. Beobachten, ob neue Erlasse ankommen.
- Dashboard: Schutz überlegen (die workers.dev-Adresse ist öffentlich, dort nur Zahlen zeigen oder Zugang schützen).
- Alte Python-Version: nur noch für Notfälle, nicht gleichzeitig dauerhaft laufen lassen.

## Fragen an Paul

1. Deploy ok? (Bild-Korrektur hochladen)
2. Backtest: erst Haiku für ca. 1,43 €, dann Sonnet mit echter Schätzung entscheiden? Oder nur August bis November?

Beantwortet am 08.12.: PC 2 Stunden an (ja), automatisches Hochladen (ja, eingerichtet), Zeitraum Juli bis November (ja, aber teurer als geschätzt), Tagesbilanz 22 Uhr bleibt, Mindest-Score 60 bleibt bis zum Backtest-Ergebnis.
