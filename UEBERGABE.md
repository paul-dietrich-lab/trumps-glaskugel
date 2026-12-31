# Übergabe Trumps Glaskugel

Stand: Donnerstag, 31.12.2026, 20:20 Uhr (Muster-Depot: 9 Verkäufe, zusammen +52,72 € nach Gebühren, 4 Kupferwerte vorgemerkt für Montag, 04.01.). Nächste Sitzung: Freitag, 01.01.2027, ab 20 Uhr.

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

## Backtest-Ergebnis (fertig am 09.12. morgens)

Grundlage: 4.075 Truth-Social-Posts 01.07.–01.12.2026 (nach dem Wissensstand der Modelle, Juni 2026). Haiku: 553 marktrelevant, 62 an Sonnet, 11 Signale ab Score 60 (alle "umgesetzte Maßnahme", keins ab 75). Kosten: Haiku 1,00 €, Sonnet 0,41 €, zusammen 1,41 €, 0 Fehler.

- 11 Signale, Treffer nach 1 Std. / 1 Tag / 5 Tagen: 45 % / 27 % / 45 % (95-%-Bereiche etwa 10–72 %). Ø nach 1 Tag −1,83 %, 2,12 Punkte schlechter als S&P 500.
- Alle 225 Sonnet-Werte: 49 % / 46 % / 42 %, Ø −0,21 % nach 1 Tag (Zufallsniveau).
- Nur Haiku ab 60 (16 Fälle): 75 % / 56 %, Ø +0,25 % – zu wenige Fälle, nach 1 Tag nicht von Zufall zu unterscheiden.
- Test-Strategie (Kauf, je 1.000 €, Stop −4 %, Ziel +8 %, Gebühren): 8 Trades, −313,50 €, 5× Stop, nie Ziel.
- Kurse: 202 Symbole, 6 ohne Daten (X, ARCH, JBSAY, MODG, MNMD, CAN.DE).
- Bericht auf dem PC: `cloud/.backtest/bericht.md` und `bericht.json`.

Lesart: kein Vorteil erkennbar. Ältere Zeiträume sind nicht sauber testbar (Modelle kennen sie). Mehr Fälle nur durch Live-Betrieb.

Frage an Paul (Karte im Thread): Live-Signale nur noch als "Beobachten" ohne Kaufvorschlag (empfohlen), weiter wie bisher, oder pausieren?

## Einzelanalyse der 11 Signale (09.12. morgens, Datei auf dem PC: `cloud/.backtest/signale_einzeln.md`)

- 11 Signale = 6 Ereignisse (je Post zwei fast gleiche Werte: Brent/WTI, GM/Ford, USD/CAD/TSX). Nach Posts: 1 klar richtig (US-Angriffe bei Hormus, 01.09., Börse offen), 1 gemischt (Kanada-Zölle ausgesetzt), 4 falsch nach 1 Tag.
- Gründe: Nachricht nicht neu/erwartet (Sable-Pipeline, E-Auto-Vorgaben), Öl vorher schon 3,6–6,5 % gelaufen (Iran 08.07.), Richtung falsch (Energie-Waffenruhe Russland–Ukraine, Öl stieg trotzdem).
- Sonnet nannte bei allen 11 „schon eingepreist“ als Hauptrisiko; der Score berücksichtigt das nicht. 6 von 11 genau Score 60.
- Eingepreist-Prüfung misst nur Post → Einstieg, nicht den Lauf davor.
- 9 von 11 bei geschlossener US-Börse; die 2 bei offener Börse waren Treffer (zu wenig Fälle; in den 225 Sonnet-Werten kein Unterschied: 45 % vs. 47 %).
- Umfeld: S&P 01.07.→01.12. −1,1 %, WTI 68 → 104 $ (+50 %): „Öl steigt“ lag im Trend.
- Untergruppen: keine belastbar besser (~40 Vergleiche). Sonnet „fällt“ nach 5 Tagen nur 32 % (23–44 %, 77 Werte/31 Posts), Sonnet-Aktien nach 5 Tagen 38 %. Horizont „Stunden“ nach 1 Std. 61 % (48–73 %), nach 1 Tag 46 %.
- Fazit: keine neue Regel ableiten (Überanpassung bei 6 Ereignissen). Stattdessen live mitschreiben.

## Beobachten-Modus (live seit 09.12., 8:09 Uhr)

`MODUS = "beobachten"` in `wrangler.toml`: Telegram „👀 Beobachtung · kein Kaufsignal“ ohne Einstieg/Stop/Ziel. Alle Werte werden nach 1 Std./1 Tag/5 Tagen geprüft; Tagesbilanz zeigt die Papier-Bilanz (gesendete Werte, nach 1 Tag).

## Dashboard (live seit 09.12., 18:55 Uhr)

https://glaskugel.glaskugel-cloud.workers.dev/dashboard – reines HTML ohne Skripte (`src/dashboard.ts`), CSP, noindex, aktualisiert sich alle 5 Min.
Inhalt: Lauf-Status und Modus, Papier-Bilanz nach 1 Tag (groß), Kennzahlen (Einträge heute, Beobachtungen, Kosten Tag/Monat mit Balken bis `MONATSBUDGET_EUR` = 5 €), letzte Beobachtungen je Post gruppiert (Notizen + Ergebnisse 1 Std./1 Tag/5 Tage), Papier-Bilanz nach Gruppen (gemeldet, alle Sonnet-Werte, mit/ohne Eingepreist-Warnung), letzte 25 Einträge mit Haiku-Grund, Quellen, Backtest-Kurzfassung.
Am 09.12. 20:06 live geprüft: lädt, Zahlen stimmen. Weißes Haus zuletzt 04.12. (stimmt mit whitehouse.gov überein, kein Fehler).
Öffentlich erreichbar (nur öffentliche Posts, Einschätzungen, Kosten). Login-Schutz (Cloudflare Access) auf Wunsch.

## Info-Meldungen (live seit 14.12., 11:48 Uhr)

Paul (14.12.): Telegram bringt ihm zu wenig Details. Bis dahin kam außer der Tagesbilanz nichts, weil kein Post Score 60 erreicht hat.
Jetzt schickt die Glaskugel für jeden marktrelevanten Post unter der Meldeschwelle eine „📰 Info“: Post mit Link, Art/Themen, bis 5 Werte mit Richtung, Horizont, Konfidenz, Score, Kurs, Bewegung seit Post, 24 Std. davor, DE-Alternative, Hauptrisiko, Begründung, Börsenstatus. Kein Kaufvorschlag.
Posts nur mit Bild oder Video erscheinen seit 23.12. als „Bild ohne Text, Inhalt siehe 💬“ statt „View image“ (`nurMedien` in `src/text.ts`, auch im Dashboard).

Bilder ganz neuer Posts werden seit 30.12. mitgelesen. Vorher nannte trumpstruth.org in den ersten Minuten oft noch die Bildadresse bei Truth Social, die Claude nicht laden kann. Dadurch wurden vom 08. bis 30.12. 57 von 111 Posts mit Bild ohne Bild geprüft, 41 davon bestanden nur aus Bildern. Jetzt warten Posts mit weniger als 280 Zeichen Text bis zu 10 Minuten auf die Kopie des Archivs (Status `wartet_bild`, `brauchtBildkopie` in `src/sources.ts`, `bilderNachtragen` in `src/db.ts`), längere Texte werden sofort geprüft. Für die Auswertung im Januar beachten: In diesen Bildern können Signale gesteckt haben, die im Muster-Depot fehlen.

Erlasse des Weißen Hauses werden seit 31.12. mit vollem Text gelesen (`erlassText` in `src/sources.ts`, höchstens 16.000 Zeichen). Vorher sah Claude nur die ersten rund 450 Zeichen aus dem Anriss des Feeds, also weder Zollsatz noch Startdatum. Betroffen waren alle Erlasse vom 08. bis 31.12., zum Beispiel Kupfer (31.12.) und Anthrazitkohle (21.12.). Der Kupfer-Erlass (15 % auf raffiniertes Kupfer ab 01.01.2027, 30 % ab 2028) wurde am 31.12. um 20:10 Uhr zur Probe neu eingelesen: vorher „kein Kandidat“, mit vollem Text Beobachtung mit Score 62. Die alte Fassung liegt in der Datenbank als Eintrag 306 (Status `test`), die neue als 313. Für die Auswertung im Januar beachten: Diese Meldung kam rund 16,5 Stunden später als normal. Die vier Käufe daraus (HG=F, FCX, SCCO, COPX) starten trotzdem zum gleichen Kurs, nämlich zum ersten handelbaren am Montag, 04.01.
Zwei Arten: Haiku fand den Post für Sonnet zu schwach („marktrelevant · Score bis …“) oder Sonnet blieb unter 60 („von Sonnet geprüft“). Keine zusätzlichen Claude-Kosten, nur Yahoo-Abrufe. Erwartet 2 bis 3 am Tag. Abschalten: `INFO_MELDUNGEN = "nein"` in `wrangler.toml`.

## Quelle trumpstruth.org: HTTP 429

Etwa 35 bis 60 der 720 Abrufe am Tag werden mit HTTP 429 abgewiesen, der nächste Abruf 2 Minuten später klappt fast immer. Gemessen vom 10. bis 22.12. über 117 Posts: Median 2 Minuten vom Post bis zur Erfassung, 90 % unter 3,5 Minuten, Maximum 12 Minuten. Kein Handlungsbedarf, solange das so bleibt.

## Papier-Depot (live seit 10.12., 0:25 Uhr)

Kein echtes Geld, keine Orders. Für jeden von Sonnet genannten Wert mit Richtung „steigt“ kauft das Depot virtuell für 1.000 € zum Kurs bei der Analyse, auch unter Score 60 (Schatten-Depot, seit 10.12. 0:30, Paul: „Ja, jetzt bauen“). Ausgewertet wird getrennt: gemeldete Werte (Score ab 60, Telegram) und alle Werte. Grund: nur etwa 2 Meldungen im Monat, aber etwa 45 Sonnet-Werte (`src/depot.ts`, Tabelle `depot`, Migration `0002_depot.sql` auf D1 angewendet).
Regeln wie die Test-Strategie im Backtest: Stop −4 %, Ziel +8 % (`STOP_LOSS_PROZENT`, `ZIEL_FAKTOR`), sonst Verkauf zur ersten Kerze nach der Haltedauer (Stunden 4 Std., 1 Tag 24 Std., mehrere Tage 72 Std., Wochen 120 Std.). 5 € Gebühr pro Order, 0,1 % Spread. Geprüft wird auf Schlusskursen (5-Minuten-Kerzen, ab 4 Tagen 30 Minuten).
Kaufkurs (seit 17.12.): Schlusskurs der ersten Kerze, die nach dem Signal endet, aber frühestens Mo bis Fr 7:30 bis 23:00 Uhr Berliner Zeit (LS Exchange, `handelbarAb` in `src/time.ts`). Vorher galt der Kurs bei der Analyse, nachts also der US-Nachbörsenkurs, den Paul nicht handeln kann. Stop, Ziel und Haltedauer rücken mit; Spalte `einstieg_bestaetigt` (Migration `0003_einstieg.sql`, auf D1 angewendet). Die Papier-Bilanz (Treffer nach 1 Std./1 Tag/5 Tagen) misst weiter ab dem Kurs bei der Analyse, also nur die Richtung.
Verkauf und Feiertage (seit 22.12.): Auch Stop, Ziel und Ende der Haltedauer zählen nur zu Zeiten, in denen Paul handeln kann (`handelbar` in `src/time.ts`). Vorher hätte das Depot nachts zwischen 23 und 2 Uhr zum US-Nachbörsenkurs verkauft. Deutsche Börsenfeiertage (Neujahr, Karfreitag, Ostermontag, 1. Mai, 24. bis 26. und 31.12., am 30.12. nur bis 14 Uhr) und NYSE-Feiertage sind berechnet, laufen also nicht ab. Die Statuszeile in Telegram zeigt sie auch an. Quellen: Handelskalender LS Exchange 2025, Tradegate 2026, NYSE 2026 bis 2028.
Erste Positionen: 17.12. Amazon und Microsoft aus dem Post zum „White House Accord on Super Intelligence“ (Sonnet Score 55, nur Schatten-Depot).
22.12.: Warrior Met Coal (HCC) und Alliance Resource Partners (ARLP) aus der Proklamation zu Anthrazit-Importen (Score 50 und 45, nur Schatten-Depot).
Nachbewertung (seit 24.12.): Die Papier-Bilanz nimmt wie der Backtest den ersten Kurs, der 1 Std., 1 Tag bzw. 5 Tage nach der Analyse gehandelt wurde (`ersterKursAb` in `src/market.ts`). Vorher zählte nachts und an Feiertagen der unveränderte letzte Kurs als „falsch“; das hätte auch die Trefferquote im Score gedrückt. Ist die Börse zu, wartet die Nachbewertung bis zu 5 Tage. Die 7 falschen 1-Stunden-Werte sind in `signal_checks` mit `stunden = -1` archiviert und werden neu berechnet.
Alle 10 Minuten (Minute 8, 18, …) werden bis zu 8 offene Positionen gegen den Kursverlauf seit dem Kauf geprüft. Liefert Yahoo bis 3 Tage nach Ablauf der Haltedauer keinen einzigen Kurs, wird der Wert als `ohne_kurse` aussortiert. „Fällt“ wird nicht gehandelt (nur mit Hebelprodukt, gesperrt).
Dashboard: Abschnitt „Papier-Depot“ mit zwei Kennzahl-Reihen (gemeldete Werte, alle Sonnet-Werte: geschlossen, offen, gesamt in €) und den letzten 20 Positionen (Chip „gemeldet“). Tagesbilanz: Block „📒 Papier-Depot“ mit beiden Gruppen, sobald es eine Position gibt.
Erste gemeldete Beobachtung: 24.12. 0:30 Uhr, Infosys „fällt“, Score 65 (Memorandum gegen die Verlagerung von Bürojobs ins Ausland). „Fällt“ wird nicht gekauft, also keine Depot-Position.
Bis 10.12. 0:20 gab es noch keine gemeldete Beobachtung, daher keine nachträglichen Käufe.

### Depotstand 27.12.2026, 23:42 Uhr (Dashboard)

Gesamt **+67,49 €** nach Gebühren: verkauft +33,03 €, offen +34,46 €. Je Wert 1.000 € virtuell, alle nur Schatten-Depot (Score unter 60).

| Wert | Kauf | Kaufkurs | Verkauf | Letzter Kurs | Änderung | Ergebnis |
|---|---|---|---|---|---|---|
| Amazon (AMZN) | 17.12., 10:05 | 253,14 $ | 18.12., 10:05 | 259,12 $ | +2,4 % | +12,62 € |
| Microsoft (MSFT) | 17.12., 10:05 | 428,47 $ | 18.12., 10:05 | 441,93 $ | +3,1 % | +20,40 € |
| Warrior Met Coal (HCC) | 21.12., 22:50 | 85,98 $ | offen | 87,91 $ | +2,2 % | +11,45 € |
| Alliance Resource Partners (ARLP) | 22.12., 15:35 | 22,19 $ | offen | 22,95 $ | +3,4 % | +23,02 € |

- Die Haltedauer der beiden Kohlewerte ist abgelaufen, wegen Feiertagen und Wochenende ist der Verkauf für Montag, 28.12. geplant (erster handelbarer Kurs).
- Lesart: vier Käufe aus nur zwei Meldungen (KI-Abkommen, Kohle-Zölle), das kann Zufall sein. Ohne Kosten wären es rund 112 €, etwa 44 € gehen für Gebühren und Spread weg. Der Backtest mit derselben Strategie war negativ (−313,50 €). Weiter nur beobachten, kein echtes Geld.
- Auswertung mit Chart: `auswertungen/muster-depot_2026-12-27.pdf` (PC und Projektdateien, nicht auf GitHub).

### Depotstand 29.12.2026, 20 Uhr

Gesamt **+52,72 €** nach Gebühren aus 9 Käufen, alle verkauft. Davon gemeldete Werte (Score ab 60): 4 Käufe, −12,39 €.

Warrior Met Coal (+24,12 €) und Alliance Resource Partners (+24,37 €) wie geplant verkauft. Neu aus Trumps Mitteilung zum US-Angriff auf Kuba (8:08 Uhr, Telegram 8:12 Uhr, Score bis 71,5, erste gemeldete Käufe):

| Wert | Gemeldet | Kaufkurs | Stand | Ergebnis |
|---|---|---|---|---|
| Lockheed Martin (LMT) | ja | 635,17 $ | verkauft 631,97 $ | −16,03 € |
| Northrop Grumman (NOC) | ja | 591,12 $ | verkauft 587,26 $ | −17,53 € |
| Öl (CL=F) | nein, Score 52 | 81,36 $ | verkauft 80,92 $ | −16,41 € |
| Rheinmetall (RHM.DE) | ja | 833,60 € | verkauft 865,90 € (29.12., 9:05) | +27,75 € |
| Gold (GC=F) | ja | 3.616,70 $ | verkauft 3.632,70 $ (29.12., 8:15) | −6,58 € |

Kuba-Käufe zusammen: −28,80 €.

- Lesart: Lockheed und Northrop standen beim ersten Yahoo-Kurs um 10 Uhr schon 1,8 % und 1,3 % höher als vor dem Post und gaben danach nach. Die Papier-Bilanz zählt sie nach 1 Std. als „richtig“, das Depot verlor trotzdem. Für die Auswertung im Januar beides getrennt zeigen.
- Seit 28.12. steht in Telegram bei Werten ohne Handel seit dem Post „Stand (Datum) · seit dem Post noch kein neuer Kurs“ statt „seit Post 0 %“ (`ohneHandelSeit` in `src/market.ts`).

## Wo was liegt

- GitHub: `paul-dietrich-lab/trumps-glaskugel`, `cloud/` = Cloud-Version und Backtest, Rest = alte PC-Version (Python)
- PC: `C:\Users\padij\Desktop\Trumps Glaskugel`, seit 27.12.2026 mit GitHub verbunden (Branch `main`). Vor der Arbeit am PC `git pull --ff-only`, von selbst aktualisiert sich der Ordner nicht. Schlüssel nur in `.env`, die ist vom Hochladen ausgeschlossen
- Node 22 aus dem Pinokio-Ordner, Wrangler ist angemeldet
- Hochladen: automatisch per Push auf `main` (Cloudflare Workers Builds). Notfalls vom PC: im Ordner `cloud` → `npm test`, dann `npx wrangler deploy`

## Nächste Schritte (wenn der PC an ist)

1. Erledigt 09.12. 8:30: Notizen je Beobachtung live (Vorlauf 24 Std., Sonnets Eingepreist-Warnung; Spalten `vorlauf_24h`, `warnung_eingepreist`, Migration auf D1 angewendet). Berichte in den Projektdateien unter `backtest/`.
2. Nach einigen Wochen: Papier-Bilanz getrennt nach Warnung ja/nein und Vorlauf groß/klein auswerten.
3. Erledigt 10.12. 0:25: Papier-Depot (Phase 3) live, 0:30 Schatten-Depot für alle Sonnet-Werte, siehe oben. 56 Tests grün.
4. Nach einigen Wochen: Depot-Ergebnis mit dem Backtest (−313 € bei 11 Signalen) vergleichen; erst danach über Phase 4 reden.

## Offene Punkte

- Federal Register: neuester Eintrag 02.12., Weißes Haus 05.12. Beobachten, ob neue Erlasse ankommen.
- Am 28.12. prüfen, ob beide Kohlewerte verkauft wurden, und das Endergebnis hier eintragen.
- Erste echte Depot-Position beobachten (Kauf bei Meldung, Prüfung alle 10 Minuten, Verkauf).
- Alte Python-Version: nur noch für Notfälle, nicht gleichzeitig dauerhaft laufen lassen.

## Fragen an Paul

Keine offenen Fragen. Am 10.12. 0:14 beschlossen: Dashboard bleibt offen, Papier-Depot bauen (Paul: „1. offen lassen 2. ja“).

Beschlossen am 09.12.: Live-Signale nur als Beobachtung (Paul: „okay mach das so“).
