// Quellen: Truth Social (trumpstruth.org), Weisses Haus, Federal Register.
// Bewusst ohne XML-Bibliothek: schnelle Regex-Auswertung, damit das CPU-Limit (10 ms) reicht.

import { kuerze } from "./text";

export interface Item {
  source: "truthsocial" | "whitehouse" | "federal_register";
  externalId: string;
  publishedAt: string; // ISO, UTC
  text: string;
  url: string;
  kind: "post" | "repost" | "quote" | "presidential_action";
  imageUrls: string[];
}

const UA = "Glaskugel/0.2 (private research tool)";

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&");
}

export function stripHtml(s: string): string {
  const t = s.replace(/<br\s*\/?>|<\/p>/gi, "\n").replace(/<[^>]+>/g, "");
  return decodeEntities(t).replace(/\n{3,}/g, "\n\n").trim();
}

function unCdata(s: string): string {
  const m = s.match(/^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/);
  return (m ? m[1] : decodeEntities(s)).trim();
}

/** Inhalt des ersten Elements mit diesem lokalen Namen (beliebiges Namespace-Praefix). */
export function tag(xml: string, local: string, anyPrefix = true): string {
  const p = anyPrefix ? "(?:[\\w-]+:)?" : "";
  const re = new RegExp(`<${p}${local}\\b[^>]*>([\\s\\S]*?)</${p}${local}>`, "i");
  const m = xml.match(re);
  return m ? unCdata(m[1]) : "";
}

/** <content:encoded> ohne Regex herausschneiden: Der Inhalt ist gross und enthaelt selbst HTML. */
function inhaltVon(item: string): string {
  const a = item.indexOf("<content:encoded>");
  const e = item.indexOf("</content:encoded>", a);
  return a < 0 || e < 0 ? "" : unCdata(item.slice(a + 17, e));
}

function attrs(tagText: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of tagText.matchAll(/([\w:-]+)="([^"]*)"/g)) out[m[1]] = decodeEntities(m[2]);
  return out;
}

/**
 * Muss dieser Post auf sein Bild warten? Direkt nach dem Post nennt trumpstruth.org noch die Adresse bei Truth Social, die
 * Claude nicht laden kann. Nach wenigen Minuten steht dort die eigene Kopie des Archivs. Posts mit laengerem Text warten nicht.
 */
export function brauchtBildkopie(item: Pick<Item, "imageUrls" | "text">): boolean {
  if (!item.imageUrls.length || item.imageUrls.every(istArchivkopie)) return false;
  return item.text.replace(/^(RT: .*|Quoted .*|View (image|video))$/gim, "").trim().length < 280;
}

export function istArchivkopie(url: string): boolean {
  return !/^https?:\/\/([\w-]+\.)*truthsocial\.com(\/|$)/i.test(url);
}

export function parseTruthFeed(xml: string): Item[] {
  const items: Item[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    if (tag(it, "removed").toLowerCase() === "true") continue;
    const link = tag(it, "link", false);
    const postType = tag(it, "postType") || "original";
    const desc = stripHtml(tag(it, "description", false));
    const images: string[] = [];
    for (const mc of it.matchAll(/<media:content\b([^>]*)>/g)) {
      const a = attrs(mc[1]);
      if (a.medium === "image" && a.url) images.push(a.url);
    }
    items.push({
      source: "truthsocial",
      externalId: tag(it, "originalId") || link,
      publishedAt: new Date(tag(it, "pubDate", false)).toISOString(),
      text: desc || tag(it, "title", false),
      url: tag(it, "originalUrl") || link,
      kind: postType === "repost" ? "repost" : postType === "quote" ? "quote" : "post",
      imageUrls: images,
    });
  }
  return items;
}

/** Hoechstlaenge eines Erlasstextes fuer Claude (rund 4.000 Token). */
export const ERLASS_MAX = 16_000;
const ERLASS_KOPF = 2_500;

/**
 * Voller Erlasstext aus <content:encoded>. Davor stehen dort Menue und Suchfeld, deshalb beginnt der Text an der Stelle, mit
 * der auch der Anriss beginnt. Wird sie nicht gefunden: null (dann bleibt es beim Anriss). Sehr lange Erlasse behalten den
 * Anfang und den Teil ab der eigentlichen Anordnung ("NOW, THEREFORE"), denn Zollsatz und Datum stehen erst dort.
 */
export function erlassText(inhalt: string, anriss: string): string | null {
  const anker = anriss.replace(/\s+/g, "").slice(0, 40);
  if (anker.length < 20) return null;
  const text = stripHtml(inhalt.replace(/<\/(h[1-6]|li|tr|div)>/gi, "\n")).replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n");
  const muster = [...anker].map((c) => c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s*");
  const start = text.search(new RegExp(muster));
  if (start < 0) return null;
  const voll = text.slice(start).replace(/\nThe post [^\n]* appeared first on [^\n]*$/, "").trim();
  if (voll.length <= ERLASS_MAX) return voll;
  const ab = voll.search(/NOW,?\s+THEREFORE/i);
  if (ab <= ERLASS_KOPF) return kuerze(voll, ERLASS_MAX);
  return `${kuerze(voll, ERLASS_KOPF)}\n[...]\n${kuerze(voll.slice(ab), ERLASS_MAX - ERLASS_KOPF - 10)}`;
}

export function parseWhiteHouseFeed(xml: string): Item[] {
  const out: Item[] = [];
  for (const m of xml.matchAll(/<item>([\s\S]*?)<\/item>/g)) {
    const it = m[1];
    const cats = [...it.matchAll(/<category>([\s\S]*?)<\/category>/g)].map((c) => unCdata(c[1]));
    const title = tag(it, "title", false);
    const summary = stripHtml(tag(it, "description", false));
    const link = tag(it, "link", false);
    out.push({
      source: "whitehouse",
      externalId: tag(it, "guid", false) || link,
      publishedAt: new Date(tag(it, "pubDate", false)).toISOString(),
      // erst beim Lesen berechnet: Der Lauf braucht den Text nur fuer neue Eintraege, das spart je Erlass rund 1 ms Rechenzeit
      get text() { return `${title}\n[${cats.join(", ")}]\n${erlassText(inhaltVon(it), summary) ?? kuerze(summary, 4000)}`; },
      url: link,
      kind: "presidential_action",
      imageUrls: [],
    });
  }
  return out;
}

export function parseFederalRegister(data: any): Item[] {
  return (data?.results ?? []).map((d: any) => {
    const date = d.signing_date || d.publication_date;
    const eo = d.executive_order_number ? ` (EO ${d.executive_order_number})` : "";
    return {
      source: "federal_register",
      externalId: d.document_number,
      publishedAt: date ? new Date(`${date}T00:00:00Z`).toISOString() : new Date().toISOString(),
      text: kuerze(`${d.subtype || "Presidential Document"}${eo}: ${d.title ?? ""}\n${d.abstract ?? ""}`.trim(), 4000),
      url: d.html_url ?? "",
      kind: "presidential_action",
      imageUrls: [],
    } as Item;
  });
}

async function get(url: string): Promise<Response> {
  const r = await fetch(url, { headers: { "User-Agent": UA } });
  if (!r.ok) throw new Error(`HTTP ${r.status} bei ${new URL(url).host}`);
  return r;
}

export async function fetchTruth(): Promise<Item[]> {
  return parseTruthFeed(await (await get("https://www.trumpstruth.org/feed?limit=15")).text());
}

export async function fetchWhiteHouse(): Promise<Item[]> {
  return parseWhiteHouseFeed(await (await get("https://www.whitehouse.gov/presidential-actions/feed/")).text());
}

export async function fetchFederalRegister(): Promise<Item[]> {
  const fields = ["title", "document_number", "publication_date", "signing_date", "html_url", "abstract", "subtype", "executive_order_number"];
  const q = new URLSearchParams([["per_page", "10"], ["order", "newest"], ["conditions[president]", "donald-trump"],
    ["conditions[type][]", "PRESDOCU"], ...fields.map((f) => ["fields[]", f] as [string, string])]);
  return parseFederalRegister(await (await get(`https://www.federalregister.gov/api/v1/documents.json?${q}`)).json());
}
