// Zweistufige Analyse mit Claude: Haiku als Vorfilter, Sonnet fuer relevante Eintraege.
import Anthropic from "@anthropic-ai/sdk";
import mapping from "./mapping.json";
import { ERLASS_MAX, type Item } from "./sources";
import { kuerze } from "./text";

export type Art = "meinung" | "drohung" | "ankuendigung_mit_termin" | "umgesetzte_massnahme";
export interface Instrument {
  name: string; yahoo_symbol: string; typ: string; richtung: "steigt" | "faellt";
  horizont: "stunden" | "1_tag" | "mehrere_tage" | "wochen"; konfidenz: number;
  in_de_handelbar: boolean; handelbare_alternative: string;
}
export interface Analyse {
  themen: string[]; art: Art; neu: boolean; instrumente: Instrument[]; hauptrisiko: string; begruendung: string;
}
/** Haiku-Vorpruefung: dieselbe Analyse wie Sonnet, plus Relevanz-Entscheidung. */
export interface Vorpruefung extends Analyse { marktrelevant: boolean; grund: string }
export interface Usage { model: string; input: number; output: number; cache_read: number; cache_write: number }

const INSTRUMENT_SCHEMA = {
  type: "object",
  properties: {
    name: { type: "string" },
    yahoo_symbol: { type: "string" },
    typ: { type: "string", enum: ["aktie", "etf", "index", "rohstoff", "waehrung", "krypto", "anleihe"] },
    richtung: { type: "string", enum: ["steigt", "faellt"] },
    horizont: { type: "string", enum: ["stunden", "1_tag", "mehrere_tage", "wochen"] },
    konfidenz: { type: "number" },
    in_de_handelbar: { type: "boolean" },
    handelbare_alternative: { type: "string" },
  },
  required: ["name", "yahoo_symbol", "typ", "richtung", "horizont", "konfidenz", "in_de_handelbar", "handelbare_alternative"],
  additionalProperties: false,
};

export const ANALYSE_SCHEMA = {
  type: "object",
  properties: {
    themen: { type: "array", items: { type: "string" } },
    art: { type: "string", enum: ["meinung", "drohung", "ankuendigung_mit_termin", "umgesetzte_massnahme"] },
    neu: { type: "boolean" },
    instrumente: { type: "array", items: INSTRUMENT_SCHEMA },
    hauptrisiko: { type: "string" },
    begruendung: { type: "string" },
  },
  required: ["themen", "art", "neu", "instrumente", "hauptrisiko", "begruendung"],
  additionalProperties: false,
};

const RELEVANZ = `Marktrelevant heisst: Die Aussage kann plausibel Kurse an den Finanzmaerkten bewegen (Aktien, Branchen,
Indizes, Rohstoffe, Waehrungen, Anleihen oder Krypto).

Marktrelevant sind zum Beispiel: Zoelle und Handelsabkommen, Sanktionen, Exportkontrollen, Aussagen zu
einzelnen Unternehmen, Energie und Oel, Medikamentenpreise, Ruestung und Kriege, Zinsen und Fed, Krypto,
Regulierung, Staatsauftraege, Steuern.
Nicht marktrelevant sind zum Beispiel: Wahlkampf, persoenliche Angriffe, Gerichtsverfahren ohne
Wirtschaftsbezug, Glueckwuensche, Feiertage, reine Repost-Werbung.

Im Zweifel: marktrelevant = true.`;

export const ANALYSE_SYSTEM = `Du bist ein nuechterner Analyst fuer ereignisgetriebenes Trading. Du bewertest oeffentliche Aussagen
von Donald Trump darauf, welche handelbaren Werte sie in den naechsten Stunden bis Wochen beeinflussen koennten.
Sachlich, ohne politische Wertung. Alle Texte auf Deutsch.

So gehst du vor:
1. Themen: kurze Stichworte (z. B. "Zoelle China", "Pharma", "Oel", "Krypto", ein Firmenname).
2. Art der Aussage:
   - meinung: Einschaetzung oder Lob/Kritik ohne konkrete Massnahme
   - drohung: angedrohte Massnahme ohne festen Termin
   - ankuendigung_mit_termin: konkrete Massnahme mit Datum oder Frist
   - umgesetzte_massnahme: unterschrieben, in Kraft oder offiziell veroeffentlicht (Erlass, Proklamation)
3. neu: false, wenn dieselbe Aussage in den letzten Posts (Kontext) schon im Wesentlichen vorkam
   oder seit Tagen bekannt ist. Dann ist sie vermutlich schon eingepreist.
4. Instrumente: hoechstens 6, die am direktesten betroffen sind. Fuer jedes:
   - yahoo_symbol exakt im Yahoo-Finance-Format (z. B. AAPL, RHM.DE, GC=F, BTC-USD, EURUSD=X, ^GSPC)
   - richtung: steigt oder faellt; horizont: stunden, 1_tag, mehrere_tage oder wochen
   - konfidenz 0 bis 1, ehrlich kalibriert: 0.5 = Muenzwurf, ueber 0.7 nur bei klarem, direktem Zusammenhang
   - in_de_handelbar: kann ein Privatanleger in Deutschland genau dieses Instrument ueber eine normale
     Direktbank kaufen? Einzelaktien (auch US-Aktien) meist ja. US-ETFs wie SPY oder XLE nein (PRIIPs).
     Indizes, Futures und Devisen direkt nein.
   - handelbare_alternative: wenn nicht handelbar, ein passender UCITS-ETF, ETC oder eine Aktie
     (Name und moeglichst Symbol), sonst leerer Text
   Wenn kein Instrument klar betroffen ist, gib eine leere Liste zurueck.
5. hauptrisiko: das staerkste Gegenargument. Beachte das bekannte Muster, dass Drohungen oft spaeter
   abgeschwaecht oder verschoben werden ("TACO-Trade"), und dass Profi-Algorithmen in Sekunden reagieren.
6. begruendung: 2 bis 3 Saetze.

Startliste "Thema -> typische Instrumente" (ergaenzen erlaubt, nicht darauf beschraenken):
${JSON.stringify(mapping, null, 1)}`;

export const VORPRUEFUNG_SCHEMA = {
  type: "object",
  properties: { marktrelevant: { type: "boolean" }, grund: { type: "string" }, ...ANALYSE_SCHEMA.properties },
  required: ["marktrelevant", "grund", ...ANALYSE_SCHEMA.required],
  additionalProperties: false,
};

export const VORPRUEFUNG_SYSTEM = `${ANALYSE_SYSTEM}

Zusaetzlich entscheidest du zuerst, ob die Aussage marktrelevant ist.
${RELEVANZ}
Wenn nicht marktrelevant: marktrelevant = false, grund in einem Satz, leere Instrumentenliste, art = meinung,
hauptrisiko und begruendung leer. Sonst die vollstaendige Analyse wie oben, grund in einem Satz.`;

export function itemBlock(item: Item): string {
  const quelle = { truthsocial: "Truth-Social-Post", whitehouse: "Weisses Haus (Presidential Actions)",
    federal_register: "Federal Register (offiziell veroeffentlicht)" }[item.source];
  const art = item.kind === "repost" ? " (Repost)" : item.kind === "quote" ? " (Zitat-Post)" : "";
  return `Quelle: ${quelle}${art}\nZeitpunkt: ${item.publishedAt.slice(0, 16)} UTC\nLink: ${item.url}\n\nText:\n${kuerze(item.text, item.source === "whitehouse" ? ERLASS_MAX + 500 : 6000)}`;
}

export function usageOf(resp: any): Usage {
  const u = resp.usage ?? {};
  return { model: resp.model, input: u.input_tokens ?? 0, output: u.output_tokens ?? 0,
    cache_read: u.cache_read_input_tokens ?? 0, cache_write: u.cache_creation_input_tokens ?? 0 };
}

function firstText(resp: any): string {
  const b = (resp.content ?? []).find((c: any) => c.type === "text");
  if (!b) throw new Error("Antwort ohne Textblock");
  return b.text;
}

const ARTEN: Art[] = ["meinung", "drohung", "ankuendigung_mit_termin", "umgesetzte_massnahme"];

/** Prueft und bereinigt die Analyse (strukturierte Ausgabe garantiert das Format, nicht die Wertebereiche). */
export function validateAnalyse(x: any): Analyse {
  if (!x || !ARTEN.includes(x.art) || !Array.isArray(x.instrumente)) throw new Error("Analyse ungueltig");
  const instrumente = x.instrumente
    .filter((i: any) => i && typeof i.yahoo_symbol === "string" && i.yahoo_symbol.trim()
      && (i.richtung === "steigt" || i.richtung === "faellt"))
    .slice(0, 6)
    .map((i: any) => ({ ...i, yahoo_symbol: i.yahoo_symbol.trim(), konfidenz: Math.min(1, Math.max(0, Number(i.konfidenz) || 0)) }));
  return { themen: (x.themen ?? []).map(String), art: x.art, neu: Boolean(x.neu), instrumente,
    hauptrisiko: String(x.hauptrisiko ?? ""), begruendung: String(x.begruendung ?? "") };
}

/** Nachrichteninhalt: bis zu 2 Bilder plus Kontext und Eintrag. ohneBilder, wenn Claude die Bilder nicht laden konnte. */
export function userContent(item: Item, context: string, ohneBilder = false): any[] {
  const content: any[] = ohneBilder ? [] : item.imageUrls.slice(0, 2).map((url) => ({ type: "image", source: { type: "url", url } }));
  const hinweis = ohneBilder && item.imageUrls.length ? "\n(Der Post enthaelt Bilder, die nicht geladen werden konnten.)" : "";
  content.push({ type: "text", text: `Letzte Eintraege als Kontext (neueste zuerst):\n${context}\n\n--- Zu bewerten ---\n${itemBlock(item)}${hinweis}` });
  return content;
}

/** Anfrage fuer die Haiku-Vorpruefung (live und im Backtest gleich). */
export function vorpruefungParams(model: string, item: Item, context: string, ohneBilder = false) {
  return {
    model,
    max_tokens: 3000,
    thinking: { type: "disabled" },
    output_config: { format: { type: "json_schema", schema: VORPRUEFUNG_SCHEMA } },
    system: [{ type: "text", text: VORPRUEFUNG_SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: userContent(item, context, ohneBilder) }],
  };
}

/** Anfrage fuer die Sonnet-Analyse. mitAusweichmodell nur live (Beta-Funktion), im Backtest ohne. */
export function analyseParams(model: string, effort: string, item: Item, context: string, ohneBilder = false, mitAusweichmodell = true) {
  return {
    model,
    max_tokens: 8000,
    ...(mitAusweichmodell ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" } : {}),
    output_config: { effort, format: { type: "json_schema", schema: ANALYSE_SCHEMA } },
    system: [{ type: "text", text: ANALYSE_SYSTEM, cache_control: { type: "ephemeral" } }],
    messages: [{ role: "user", content: userContent(item, context, ohneBilder) }],
  };
}

/** Antwort der Vorpruefung auswerten. null = abgelehnt. */
export function parseVorpruefung(resp: any): Vorpruefung | null {
  if (resp.stop_reason === "refusal") return null;
  if (resp.stop_reason === "max_tokens") throw new Error("Vorpruefung abgeschnitten");
  const x = JSON.parse(firstText(resp));
  return { ...validateAnalyse(x), marktrelevant: Boolean(x.marktrelevant), grund: String(x.grund ?? "") };
}

export function parseAnalyse(resp: any): Analyse | null {
  if (resp.stop_reason === "refusal") return null;
  if (resp.stop_reason === "max_tokens") throw new Error("Analyse abgeschnitten");
  return validateAnalyse(JSON.parse(firstText(resp)));
}

/** Claude konnte ein Bild nicht herunterladen (z. B. "400 Unable to download the file"). */
export function istBildFehler(e: any): boolean {
  const text = String(e?.message ?? e?.error?.message ?? e ?? "");
  return (e?.status === 400 || /\b400\b|invalid_request/.test(text)) && /download|image|bild|fetch the url/i.test(text);
}

export class Claude {
  private bildFehler = new Set<string>(); // Posts, deren Bilder Claude nicht laden konnte

  constructor(private client: Anthropic, private preModel: string, private mainModel: string, private effort: string) {}

  /** Erst mit Bildern versuchen; kann Claude sie nicht laden, ohne Bilder wiederholen. */
  private async mitBildern<T>(item: Item, aufruf: (ohneBilder: boolean) => Promise<T>): Promise<T> {
    const key = `${item.source}:${item.externalId}`;
    if (!item.imageUrls.length || this.bildFehler.has(key)) return aufruf(item.imageUrls.length > 0);
    try {
      return await aufruf(false);
    } catch (e) {
      if (!istBildFehler(e)) throw e;
      this.bildFehler.add(key);
      console.log(`Bild nicht ladbar, Analyse ohne Bild (${item.imageUrls[0].split("/")[2]})`);
      return aufruf(true);
    }
  }

  /** Stufe 1 (guenstig): Haiku entscheidet Relevanz und macht eine erste Analyse. null = Haiku hat abgelehnt. */
  async vorpruefung(item: Item, context: string): Promise<{ result: Vorpruefung | null; usage: Usage }> {
    const resp: any = await this.mitBildern(item, (ohne) =>
      this.client.messages.create(vorpruefungParams(this.preModel, item, context, ohne) as any));
    return { result: parseVorpruefung(resp), usage: usageOf(resp) };
  }

  /** Stufe 2: Sonnet prueft genau. Lehnt Sonnet ab, springt automatisch ein anderes Modell ein. */
  async analyse(item: Item, context: string): Promise<{ result: Analyse | null; usage: Usage }> {
    const resp: any = await this.mitBildern(item, (ohne) =>
      this.client.beta.messages.create(analyseParams(this.mainModel, this.effort, item, context, ohne) as any));
    return { result: parseAnalyse(resp), usage: usageOf(resp) };
  }
}
