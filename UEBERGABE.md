# Übergabe Trumps Glaskugel

Stand: Dienstag, 08.12.2026, 11:10 Uhr. Nächste Arbeitssitzung: heute ab 20 Uhr.

## Was jetzt läuft

- **Cloud-Version (Cloudflare, kostenlos)** läuft rund um die Uhr, auch wenn der PC aus ist.
  - Statusseite fürs Handy: https://glaskugel.glaskugel-cloud.workers.dev (Kurs-Check: `/kurs-test`)
  - Zeitplan: alle 2 Minuten Truth Social, alle 10 Minuten Weißes Haus und Federal Register
  - Datenbank: Cloudflare D1 `glaskugel`, Schlüssel als Cloudflare-Secrets hinterlegt
  - Ablauf pro neuem Post: Haiku prüft vor (Relevanz und erste Einschätzung, etwa 0,1 Cent) → nur wenn ein Signal möglich ist (Score ab 40), prüft Sonnet genau (etwa 2,4 Cent) → Kurse von Yahoo → Score → Telegram ab Score 60
  - Nachbewertung der Signale nach 1 Std., 1 Tag und 5 Tagen, Tagesbilanz um 22 Uhr auf Telegram
  - Tageslimit Claude: 0,15 € (heute schon 0,048 € durch zwei Tests verbraucht)
- **Geprüft:** Startnachricht auf Telegram angekommen, Test-Signal (erfundener Zoll auf Chips aus Taiwan, TSMC fällt, Score 65) angekommen, Yahoo-Kurse aus der Cloud erreichbar. Testdaten sind aus der Statistik entfernt.
- **PC-Version (Python)** läuft nicht. Sie bleibt für Backtest und Auswertungen. Nicht gleichzeitig dauerhaft starten, sonst kommen Signale doppelt.

## Wo was liegt

- GitHub: `paul-dietrich-lab/trumps-glaskugel`, Ordner `cloud/` = Cloud-Version, Rest = PC-Version
- PC: `C:\Users\padij\Desktop\Trumps Glaskugel` (kein Git), Schlüssel nur in `.env` dort
- Auf dem PC: Node 22 aus dem Pinokio-Ordner, Wrangler ist bei Cloudflare angemeldet
- Neu hochladen nach Änderungen: im Ordner `cloud` → `npm test`, dann `npx wrangler deploy`

## Offene Punkte

1. **Rechenzeit:** Ein Lauf braucht 12 bis 40 ms, der Gratis-Plan nennt 10 ms. Cloudflare hat bisher alle Läufe als erfolgreich gewertet. Beobachten (Cloudflare-Auswertung); falls Abbrüche kommen, Bundle verkleinern.
2. **PC-Version noch mit alter Logik** (Haiku nur als Vorfilter). Für den Backtest an die Cloud-Logik angleichen.
3. **Federal Register:** neuester Eintrag war vom 30.11. Prüfen, ob der Filter zu eng ist.
4. **Verzögerung von trumpstruth.org** gegenüber Truth Social messen (Spalte `latency`, Schritt `post_bis_nachricht`).
5. Erste echte Signale abwarten und Haiku- gegen Sonnet-Einschätzung vergleichen (beide stehen in der Tabelle `analyses`).

## Nächste Schritte heute Abend (ab 20 Uhr)

1. Tagesbilanz ansehen: Wie viele echte Posts, wie viele marktrelevant, wie oft Sonnet, Kosten.
2. Rechenzeit und Fehler in der Cloudflare-Auswertung prüfen.
3. **Phase 2 starten: Backtest.** Plan: alte Posts nach dem Wissensstand der Modelle laden, mit derselben Haiku/Sonnet-Logik bewerten, mit den Kursen danach vergleichen, Vorwissen sauber trennen. Einmalig 6 bis 8 € (von dir freigegeben). Ehrlich auswerten, ob die Strategie etwas bringt.
4. Danach Dashboard (Trefferquote, Signale, Kosten) als Webseite.

## Fragen an dich für heute Abend

1. Passt die Tagesbilanz um 22 Uhr, oder lieber zu einer anderen Uhrzeit bzw. gar nicht?
2. Mindest-Score 60 für ein Signal: so lassen, oder lieber weniger, dafür sicherere Signale (z. B. 70)?
3. Backtest-Zeitraum: so weit zurück wie möglich, oder nur die letzten Monate?
