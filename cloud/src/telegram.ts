// Telegram-Nachrichten (Bot-API, HTML). Der Token wird nie ausgegeben oder geloggt.
import type { Analyse } from "./claude";
import type { Item } from "./sources";
import type { Vorschlag } from "./score";
import { berlin } from "./time";
import { kuerze, nurMedien } from "./text";

const HORIZONT_TEXT: Record<string, string> = { stunden: "Stunden", "1_tag": "1 Tag", mehrere_tage: "mehrere Tage", wochen: "Wochen" };
const ART_TEXT: Record<string, string> = { meinung: "Meinung", drohung: "Drohung",
  ankuendigung_mit_termin: "Ankündigung mit Termin", umgesetzte_massnahme: "umgesetzte Maßnahme" };

export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export function deNum(x: number, nach = 2): string {
  const [ganz, rest] = Math.abs(x).toFixed(nach).split(".");
  const mitPunkten = ganz.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return `${x < 0 ? "-" : ""}${mitPunkten}${rest ? "," + rest : ""}`;
}

export const dePct = (x: number | null) => (x === null ? "–" : `${x >= 0 ? "+" : "−"}${deNum(Math.abs(x), 1)} %`);

export interface Zeile {
  id?: number; symbol: string; name: string; richtung: string; horizont: string; konfidenz: number; score: number;
  preis: number | null; move: number | null; eingepreist: boolean; in_de_handelbar: boolean; alternative: string;
  vorschlag: Vorschlag | null;
  vorlauf?: number | null; // Kurslauf 24 Std. vor dem Post (nur Notiz)
  ohneHandelSeit?: Date | null; // seit dem Post noch kein Handel: Zeitpunkt des letzten Kurses
}

/** Nennt Sonnet "schon eingepreist" als Risiko? Im Backtest bei allen 11 Fehlsignalen der Fall. Nur Notiz, kein Score-Einfluss. */
export function warntEingepreist(text: string): boolean {
  return /einge?prei(s|ß)t|priced[ -]?in|(bereits|schon|weitgehend) (im (kurs|preis)|erwartet|vorweggenommen|eskomptiert)/i.test(text);
}

/**
 * Art der Meldung:
 * - signal: Kaufsignal mit Einstieg/Stop/Ziel (nur mit MODUS = "signal")
 * - beobachtung: Sonnet ab Score 60, ohne Kaufvorschlag (Backtest Juli bis Nov 2026 ohne Vorteil)
 * - info_sonnet: von Sonnet geprueft, aber unter Score 60
 * - info_haiku: marktrelevant laut Haiku, fuer Sonnet zu schwach (schnelle Einschaetzung)
 * true/false stehen fuer beobachtung/signal (aeltere Aufrufe).
 */
export type Meldung = "signal" | "beobachtung" | "info_sonnet" | "info_haiku";

export function formatSignal(item: Item, a: Analyse, zeilen: Zeile[], marktstatus: string, art: boolean | Meldung = false): string {
  const modus: Meldung = art === true ? "beobachtung" : art === false ? "signal" : art;
  const t = berlin(new Date(item.publishedAt));
  let text = item.text.split(/\s+/).join(" ");
  if (text.length > 300) text = kuerze(text, 297) + "…";
  const medien = nurMedien(item.text);
  const zitat = medien ? `${medien}, Inhalt siehe 💬` : `„${esc(text)}“`;
  const best = zeilen.length ? Math.max(...zeilen.map((z) => z.score)) : 0;
  const kopf: Record<Meldung, string> = {
    signal: `🔮 <b>Signal</b> · Score ${deNum(best, 0)}/100`,
    beobachtung: `👀 <b>Beobachtung</b> · Score ${deNum(best, 0)}/100 · kein Kaufsignal`,
    info_sonnet: `📰 <b>Info</b> · von Sonnet geprüft · Score ${deNum(best, 0)}/100, unter der Meldeschwelle`,
    info_haiku: `📰 <b>Info</b> · marktrelevant · Score bis ${deNum(best, 0)}/100 · kein Signal`,
  };
  const out = [
    kopf[modus],
    `<i>${t.ddmm} ${t.hhmm} Uhr:</i> ${zitat} <a href="${esc(item.url)}">Link</a>`,
    `Art: ${ART_TEXT[a.art] ?? a.art} · ${a.neu ? "neu" : "Wiederholung"} · Themen: ${esc(a.themen.join(", "))}`,
    "",
  ];
  for (const z of zeilen) {
    out.push(`${z.richtung === "steigt" ? "📈" : "📉"} <b>${esc(z.symbol)}</b> (${esc(z.name)}) ${z.richtung === "faellt" ? "fällt" : esc(z.richtung)} · `
      + `${HORIZONT_TEXT[z.horizont] ?? z.horizont} · Konfidenz ${deNum(z.konfidenz, 2)} · Score ${deNum(z.score, 0)}`);
    const stand = z.ohneHandelSeit ? berlin(z.ohneHandelSeit) : null;
    if (z.preis) out.push(`   Kurs ${deNum(z.preis)}${stand ? ` (Stand ${stand.ddmm} ${stand.hhmm} Uhr) · ⏳ seit dem Post noch kein neuer Kurs, beim Broker prüfen` : ` · seit Post ${dePct(z.move)}`}`
      + `${z.vorlauf !== undefined && z.vorlauf !== null ? ` · 24 Std. davor ${dePct(z.vorlauf)}` : ""}${z.eingepreist ? " · ⚠️ schon eingepreist" : ""}`);
    else out.push("   Kurs gerade nicht abrufbar, bitte selbst prüfen");
    if (z.vorschlag && modus === "signal") {
      const v = z.vorschlag;
      out.push(z.richtung === "steigt"
        ? `   Vorschlag: Einstieg ~${deNum(v.einstieg)} · Stop ${deNum(v.stop)} · Ziel ${deNum(v.ziel)}`
        : `   Vorschlag: meiden bzw. Bestand prüfen · Ziel ${deNum(v.ziel)} · ungültig über ${deNum(v.stop)} (Short nur mit Hebelprodukt, gesperrt)`);
    }
    if (!z.in_de_handelbar && z.alternative) out.push(`   In DE handelbar über: ${esc(z.alternative)}`);
  }
  const wer = modus === "info_haiku" ? "Haiku" : "Sonnet";
  out.push("", `⚠️ <b>Hauptrisiko:</b> ${esc(a.hauptrisiko)}`);
  if (warntEingepreist(a.hauptrisiko)) {
    out.push(modus === "signal" || modus === "beobachtung"
      ? "🔎 Notiz: Sonnet hält es selbst für vermutlich schon eingepreist (im Backtest bei allen Fehlsignalen)."
      : `🔎 Notiz: ${wer} hält es selbst für vermutlich schon eingepreist.`);
  }
  const fuss: Record<Meldung, string> = {
    signal: "<i>Signal mit Unsicherheit, keine Garantie. Die Entscheidung liegt bei dir.</i>",
    beobachtung: "<i>Nur zur Beobachtung: Im Backtest (Juli bis November 2026) hätten solche Signale Geld verloren. Ich schreibe es als Papier-Trade mit und werte es nach 1 Std., 1 Tag und 5 Tagen aus.</i>",
    info_sonnet: "<i>Nur zur Info, kein Kaufsignal: Sonnet sieht zu wenig Konfidenz oder Neuigkeit. Werte mit „steigt“ laufen im Schatten-Depot mit.</i>",
    info_haiku: "<i>Nur zur Info, kein Kaufsignal: schnelle Einschätzung von Haiku, nicht genau geprüft. Für eine genaue Prüfung durch Sonnet war sie zu schwach.</i>",
  };
  out.push(`💬 ${esc(a.begruendung)}`, `🕒 ${marktstatus}`, fuss[modus]);
  return out.join("\n");
}

export interface Sender { send(text: string): Promise<boolean> }

export class Telegram implements Sender {
  constructor(private token: string, private chatId: string,
    private doFetch: (url: string, init?: RequestInit) => Promise<Response> = (url, init) => fetch(url, init)) {}

  async send(text: string): Promise<boolean> {
    if (!this.token || !this.chatId) return false;
    try {
      const r = await this.doFetch(`https://api.telegram.org/bot${this.token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id: this.chatId, text: kuerze(text, 4000), parse_mode: "HTML", disable_web_page_preview: true }),
        signal: AbortSignal.timeout(15000),
      });
      if (!r.ok) console.log(`Telegram-Fehler: HTTP ${r.status}`);
      return r.ok;
    } catch (e) {
      console.log(`Telegram nicht erreichbar: ${(e as Error).name}`);
      return false;
    }
  }
}
