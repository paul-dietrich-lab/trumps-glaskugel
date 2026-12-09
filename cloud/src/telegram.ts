// Telegram-Nachrichten (Bot-API, HTML). Der Token wird nie ausgegeben oder geloggt.
import type { Analyse } from "./claude";
import type { Item } from "./sources";
import type { Vorschlag } from "./score";
import { berlin } from "./time";
import { kuerze } from "./text";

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
}

/** Nennt Sonnet "schon eingepreist" als Risiko? Im Backtest bei allen 11 Fehlsignalen der Fall. Nur Notiz, kein Score-Einfluss. */
export function warntEingepreist(text: string): boolean {
  return /einge?prei(s|ß)t|priced[ -]?in|(bereits|schon|weitgehend) (im (kurs|preis)|erwartet|vorweggenommen|eskomptiert)/i.test(text);
}

/** beobachten = true: Hinweis statt Kaufsignal, ohne Einstieg/Stop/Ziel (Backtest Juli bis Nov 2026 ohne Vorteil). */
export function formatSignal(item: Item, a: Analyse, zeilen: Zeile[], marktstatus: string, beobachten = false): string {
  const t = berlin(new Date(item.publishedAt));
  let text = item.text.split(/\s+/).join(" ");
  if (text.length > 300) text = kuerze(text, 297) + "…";
  const best = Math.max(...zeilen.map((z) => z.score));
  const out = [
    beobachten ? `👀 <b>Beobachtung</b> · Score ${deNum(best, 0)}/100 · kein Kaufsignal` : `🔮 <b>Signal</b> · Score ${deNum(best, 0)}/100`,
    `<i>${t.ddmm} ${t.hhmm} Uhr:</i> „${esc(text)}“ <a href="${esc(item.url)}">Link</a>`,
    `Art: ${ART_TEXT[a.art] ?? a.art} · ${a.neu ? "neu" : "Wiederholung"} · Themen: ${esc(a.themen.join(", "))}`,
    "",
  ];
  for (const z of zeilen) {
    out.push(`${z.richtung === "steigt" ? "📈" : "📉"} <b>${esc(z.symbol)}</b> (${esc(z.name)}) ${z.richtung} · `
      + `${HORIZONT_TEXT[z.horizont] ?? z.horizont} · Konfidenz ${deNum(z.konfidenz, 2)} · Score ${deNum(z.score, 0)}`);
    if (z.preis) out.push(`   Kurs ${deNum(z.preis)} · seit Post ${dePct(z.move)}`
      + `${z.vorlauf !== undefined && z.vorlauf !== null ? ` · 24 Std. davor ${dePct(z.vorlauf)}` : ""}${z.eingepreist ? " · ⚠️ schon eingepreist" : ""}`);
    else out.push("   Kurs gerade nicht abrufbar, bitte selbst prüfen");
    if (z.vorschlag && !beobachten) {
      const v = z.vorschlag;
      out.push(z.richtung === "steigt"
        ? `   Vorschlag: Einstieg ~${deNum(v.einstieg)} · Stop ${deNum(v.stop)} · Ziel ${deNum(v.ziel)}`
        : `   Vorschlag: meiden bzw. Bestand prüfen · Ziel ${deNum(v.ziel)} · ungültig über ${deNum(v.stop)} (Short nur mit Hebelprodukt, gesperrt)`);
    }
    if (!z.in_de_handelbar && z.alternative) out.push(`   In DE handelbar über: ${esc(z.alternative)}`);
  }
  out.push("", `⚠️ <b>Hauptrisiko:</b> ${esc(a.hauptrisiko)}`);
  if (warntEingepreist(a.hauptrisiko)) out.push("🔎 Notiz: Sonnet hält es selbst für vermutlich schon eingepreist (im Backtest bei allen Fehlsignalen).");
  out.push(`💬 ${esc(a.begruendung)}`, `🕒 ${marktstatus}`,
    beobachten
      ? "<i>Nur zur Beobachtung: Im Backtest (Juli bis November 2026) hätten solche Signale Geld verloren. Ich schreibe es als Papier-Trade mit und werte es nach 1 Std., 1 Tag und 5 Tagen aus.</i>"
      : "<i>Signal mit Unsicherheit, keine Garantie. Die Entscheidung liegt bei dir.</i>");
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
