// Datenbank-Zugriffe (Cloudflare D1, SQLite-Dialekt).
import type { Usage } from "./claude";
import { istArchivkopie, type Item } from "./sources";
import { kuerze } from "./text";
import { DEPOT, type Position, type Pruefung } from "./depot";

export interface ItemRow {
  id: number; source: Item["source"]; external_id: string; kind: Item["kind"]; published_at: string;
  text: string; url: string; image_urls: string; status: string; tries: number;
}

export const iso = (d: Date) => d.toISOString();

export function toItem(r: ItemRow): Item {
  return { source: r.source, externalId: r.external_id, kind: r.kind, publishedAt: r.published_at,
    text: r.text, url: r.url, imageUrls: JSON.parse(r.image_urls || "[]") };
}

export async function getState(db: D1Database, key: string): Promise<string | null> {
  return (await db.prepare("SELECT value FROM state WHERE key=?").bind(key).first<string>("value")) ?? null;
}

export async function setState(db: D1Database, key: string, value: string): Promise<void> {
  await db.prepare("INSERT INTO state(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .bind(key, value).run();
}

/** Nur die Eintraege, die noch nicht in der Datenbank sind. */
export async function filterNew(db: D1Database, items: Item[]): Promise<Item[]> {
  if (!items.length) return [];
  const out: Item[] = [];
  const bySource = new Map<string, Item[]>();
  for (const it of items) bySource.set(it.source, [...(bySource.get(it.source) ?? []), it]);
  for (const [source, list] of bySource) {
    const ids = list.map((i) => i.externalId);
    const rows = await db.prepare(`SELECT external_id FROM items WHERE source=? AND external_id IN (${ids.map(() => "?").join(",")})`)
      .bind(source, ...ids).all<{ external_id: string }>();
    const known = new Set(rows.results.map((r) => r.external_id));
    const seen = new Set<string>();
    for (const it of list) if (!known.has(it.externalId) && !seen.has(it.externalId)) { seen.add(it.externalId); out.push(it); }
  }
  return out;
}

export async function insertItems(db: D1Database, items: { item: Item; status: string }[], now: Date): Promise<void> {
  if (!items.length) return;
  const stmt = db.prepare("INSERT OR IGNORE INTO items(source,external_id,kind,published_at,fetched_at,text,url,image_urls,status)"
    + " VALUES(?,?,?,?,?,?,?,?,?)");
  await db.batch(items.map(({ item: i, status }) =>
    stmt.bind(i.source, i.externalId, i.kind, i.publishedAt, iso(now), i.text, i.url, JSON.stringify(i.imageUrls), status)));
}

/** Posts, die auf die Archivkopie ihres Bildes warten: freigeben, sobald sie im Feed steht oder `bis` erreicht ist (dann ohne Bild). */
export async function bilderNachtragen(db: D1Database, feed: Item[], bis: Date): Promise<number> {
  const wartend = (await db.prepare("SELECT id, external_id, fetched_at FROM items WHERE status='wartet_bild'")
    .all<{ id: number; external_id: string; fetched_at: string }>()).results;
  const frei: D1PreparedStatement[] = [];
  for (const w of wartend) {
    const kopie = feed.find((i) => i.source === "truthsocial" && i.externalId === w.external_id && i.imageUrls.length > 0
      && i.imageUrls.every(istArchivkopie));
    if (kopie) {
      frei.push(db.prepare("UPDATE items SET status='neu', image_urls=? WHERE id=? AND status='wartet_bild'")
        .bind(JSON.stringify(kopie.imageUrls), w.id));
    } else if (w.fetched_at <= iso(bis)) {
      frei.push(db.prepare("UPDATE items SET status='neu' WHERE id=? AND status='wartet_bild'").bind(w.id));
    }
  }
  if (frei.length) await db.batch(frei);
  return frei.length;
}

/** Haengengebliebene Eintraege (Lauf abgebrochen) wieder freigeben, nach 3 Versuchen aufgeben. */
export async function releaseStale(db: D1Database, now: Date): Promise<void> {
  const grenze = iso(new Date(now.getTime() - 20 * 60_000));
  await db.prepare("UPDATE items SET status=CASE WHEN tries>=3 THEN 'fehler' ELSE 'neu' END WHERE status='in_arbeit' AND claimed_at<?")
    .bind(grenze).run();
}

/** Naechsten offenen Eintrag fuer diesen Lauf reservieren (verhindert Doppel-Analysen bei ueberlappenden Laeufen). */
export async function claimNext(db: D1Database, now: Date): Promise<ItemRow | null> {
  for (let versuch = 0; versuch < 3; versuch++) {
    const row = await db.prepare("SELECT * FROM items WHERE status='neu' ORDER BY published_at ASC LIMIT 1").first<ItemRow>();
    if (!row) return null;
    const r = await db.prepare("UPDATE items SET status='in_arbeit', claimed_at=?, tries=tries+1 WHERE id=? AND status='neu'")
      .bind(iso(now), row.id).run();
    if (r.meta.changes === 1) return { ...row, tries: row.tries + 1 };
  }
  return null;
}

export async function setStatus(db: D1Database, id: number, status: string): Promise<void> {
  await db.prepare("UPDATE items SET status=? WHERE id=?").bind(status, id).run();
}

export async function recentContext(db: D1Database, row: ItemRow, limit = 50): Promise<string> {
  const rows = await db.prepare("SELECT source, published_at, substr(text,1,600) AS text FROM items WHERE published_at<=? AND id!=?"
    + " ORDER BY published_at DESC LIMIT ?").bind(row.published_at, row.id, limit)
    .all<{ source: string; published_at: string; text: string }>();
  if (!rows.results.length) return "(keine)";
  return rows.results.map((r) => `- [${r.source} ${r.published_at.slice(0, 16)}] ${kuerze(r.text.split(/\s+/).join(" "), 220)}`).join("\n");
}

export async function recordCost(db: D1Database, now: Date, day: string, purpose: string, u: Usage, eur: number): Promise<void> {
  await db.prepare("INSERT INTO api_costs(created_at,day,model,purpose,input_tokens,output_tokens,cache_read_tokens,cache_write_tokens,cost_eur)"
    + " VALUES(?,?,?,?,?,?,?,?,?)").bind(iso(now), day, u.model, purpose, u.input, u.output, u.cache_read, u.cache_write, eur).run();
}

export async function costForDay(db: D1Database, day: string): Promise<number> {
  return (await db.prepare("SELECT COALESCE(SUM(cost_eur),0) AS s FROM api_costs WHERE day=?").bind(day).first<number>("s")) ?? 0;
}

export async function insertAnalysis(db: D1Database, itemId: number, now: Date, pre: unknown, analysis: unknown, model: string, ms: number) {
  await db.prepare("INSERT INTO analyses(item_id,created_at,prefilter_json,analysis_json,model,latency_ms) VALUES(?,?,?,?,?,?)")
    .bind(itemId, iso(now), JSON.stringify(pre), analysis ? JSON.stringify(analysis) : null, model, ms).run();
}

export async function logLatency(db: D1Database, itemId: number, step: string, ms: number, now: Date) {
  await db.prepare("INSERT INTO latency(item_id,step,ms,created_at) VALUES(?,?,?,?)").bind(itemId, step, ms, iso(now)).run();
}

export interface SignalInsert {
  symbol: string; name: string; richtung: string; horizont: string; konfidenz: number; score: number;
  preis_beim_post: number | null; preis_beim_signal: number | null; bewegung_seit_post: number | null; eingepreist: boolean;
  vorlauf_24h?: number | null; warnung_eingepreist?: boolean; // nur Notizen fuer die spaetere Auswertung
}

export async function insertSignals(db: D1Database, itemId: number, art: string, themen: string[], now: Date, s: SignalInsert[]): Promise<number[]> {
  if (!s.length) return [];
  const stmt = db.prepare("INSERT INTO signals(item_id,created_at,symbol,name,richtung,horizont,art,themen,konfidenz,score,"
    + "preis_beim_post,preis_beim_signal,bewegung_seit_post,eingepreist,vorlauf_24h,warnung_eingepreist) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)");
  const res = await db.batch(s.map((x) => stmt.bind(itemId, iso(now), x.symbol, x.name, x.richtung, x.horizont, art,
    JSON.stringify(themen), x.konfidenz, x.score, x.preis_beim_post, x.preis_beim_signal, x.bewegung_seit_post, x.eingepreist ? 1 : 0,
    x.vorlauf_24h ?? null, x.warnung_eingepreist === undefined ? null : x.warnung_eingepreist ? 1 : 0)));
  return res.map((r) => Number(r.meta.last_row_id));
}

export async function markSent(db: D1Database, ids: number[]): Promise<void> {
  if (ids.length) await db.prepare(`UPDATE signals SET gesendet=1 WHERE id IN (${ids.map(() => "?").join(",")})`).bind(...ids).run();
}

/** Trefferquote frueherer Signale gleicher Art nach 24 Std., erst ab 5 Pruefungen. */
export async function hitRate(db: D1Database, art: string, stunden = 24, minN = 5): Promise<number | null> {
  const r = await db.prepare("SELECT AVG(c.treffer) AS q, COUNT(*) AS n FROM signal_checks c JOIN signals s ON s.id=c.signal_id"
    + " WHERE c.stunden=? AND c.treffer IS NOT NULL AND s.art=?").bind(stunden, art).first<{ q: number | null; n: number }>();
  return r && r.n >= minN && r.q !== null ? Number(r.q) : null;
}

/** Papier-Trading: alle gesendeten Werte, gepruefte Rendite nach `stunden` in Signalrichtung. */
export async function papierBilanz(db: D1Database, stunden = 24): Promise<{ n: number; treffer: number; schnitt: number | null }> {
  const r = await db.prepare("SELECT COUNT(*) AS n, COALESCE(SUM(c.treffer),0) AS treffer, AVG(c.rendite) AS schnitt FROM signal_checks c"
    + " JOIN signals s ON s.id=c.signal_id WHERE s.gesendet=1 AND c.stunden=? AND c.rendite IS NOT NULL").bind(stunden)
    .first<{ n: number; treffer: number; schnitt: number | null }>();
  return { n: Number(r?.n ?? 0), treffer: Number(r?.treffer ?? 0), schnitt: r?.schnitt === null || r?.schnitt === undefined ? null : Number(r.schnitt) };
}

// ---------- Papier-Depot ----------

export async function oeffnePosition(db: D1Database, signalId: number, p: Omit<Position, "id" | "signal_id">): Promise<void> {
  await db.prepare("INSERT OR IGNORE INTO depot(signal_id,eroeffnet_at,symbol,einstieg,stop,ziel,einsatz_eur,bis) VALUES(?,?,?,?,?,?,?,?)")
    .bind(signalId, p.eroeffnet_at, p.symbol, p.einstieg, p.stop, p.ziel, p.einsatz_eur, p.bis).run();
}

export async function offenePositionen(db: D1Database, limit: number): Promise<Position[]> {
  const r = await db.prepare("SELECT id, signal_id, symbol, eroeffnet_at, einstieg, stop, ziel, einsatz_eur, bis, einstieg_bestaetigt FROM depot"
    + " WHERE status='offen' ORDER BY geprueft_at IS NOT NULL, geprueft_at, id LIMIT ?").bind(limit).all<Position>();
  return r.results;
}

export async function aktualisierePosition(db: D1Database, id: number, now: Date, e: Pruefung): Promise<void> {
  if (e.status !== "ohne_kurse" && e.einstieg) {
    const k = e.einstieg;
    await db.prepare("UPDATE depot SET einstieg=?, stop=?, ziel=?, eroeffnet_at=?, bis=?, einstieg_bestaetigt=1 WHERE id=?")
      .bind(k.preis, k.stop, k.ziel, k.zeit, k.bis, id).run();
  }
  if (e.status === "offen") {
    await db.prepare("UPDATE depot SET letzter_kurs=COALESCE(?,letzter_kurs), geprueft_at=? WHERE id=?").bind(e.letzter, iso(now), id).run();
  } else if (e.status === "ohne_kurse") {
    await db.prepare("UPDATE depot SET status='ohne_kurse', geschlossen_at=?, geprueft_at=? WHERE id=?").bind(iso(now), iso(now), id).run();
  } else {
    await db.prepare("UPDATE depot SET status='geschlossen', geschlossen_at=?, ausstieg=?, grund=?, rendite=?, ergebnis_eur=?,"
      + " letzter_kurs=?, geprueft_at=? WHERE id=?").bind(e.zeitpunkt, e.ausstieg, e.grund, e.rendite, e.ergebnisEur, e.ausstieg, iso(now), id).run();
  }
}

export interface DepotStand { offen: number; geschlossen: number; summeEur: number; stops: number; ziele: number; offenEur: number }

/** Stand des Depots: nur gemeldete Werte oder alle (Schatten-Depot). Aussortierte Werte ohne Kurse zaehlen nicht. */
export async function depotStand(db: D1Database, nurGemeldet = false): Promise<DepotStand> {
  const r = await db.prepare("SELECT"
    + " COALESCE(SUM(d.status='offen'),0) AS offen, COALESCE(SUM(d.status='geschlossen'),0) AS geschlossen,"
    + " COALESCE(SUM(CASE WHEN d.status='geschlossen' THEN d.ergebnis_eur END),0) AS summeEur,"
    + " COALESCE(SUM(d.grund='stop'),0) AS stops, COALESCE(SUM(d.grund='ziel'),0) AS ziele,"
    + " COALESCE(SUM(CASE WHEN d.status='offen' AND d.einstieg_bestaetigt=1 AND d.letzter_kurs IS NOT NULL"
    + "   THEN d.einsatz_eur*((d.letzter_kurs/d.einstieg-1)*100-?)/100-?*2 END),0) AS offenEur"
    + " FROM depot d JOIN signals s ON s.id=d.signal_id WHERE (?=0 OR s.gesendet=1)")
    .bind(DEPOT.spreadProzent, DEPOT.gebuehrProOrderEur, nurGemeldet ? 1 : 0).first<DepotStand>();
  return { offen: 0, geschlossen: 0, summeEur: 0, stops: 0, ziele: 0, offenEur: 0, ...(r ?? {}) };
}

export interface DueCheck { id: number; symbol: string; richtung: string; preis_beim_signal: number; created_at: string; stunden: number }

/** Faellige Nachbewertungen. Zufaellige Reihenfolge, damit Werte an geschlossenen Boersen die anderen nicht aufhalten. */
export async function dueChecks(db: D1Database, now: Date, stundenListe: number[], limit: number): Promise<DueCheck[]> {
  const teile = stundenListe.map(() => "SELECT s.id, s.symbol, s.richtung, s.preis_beim_signal, s.created_at, ? AS stunden FROM signals s"
    + " WHERE s.preis_beim_signal IS NOT NULL AND s.created_at<=?"
    + " AND NOT EXISTS (SELECT 1 FROM signal_checks c WHERE c.signal_id=s.id AND c.stunden=?)");
  const args = stundenListe.flatMap((h) => [h, iso(new Date(now.getTime() - h * 3600_000)), h]);
  const rows = await db.prepare(`SELECT * FROM (${teile.join(" UNION ALL ")}) ORDER BY random() LIMIT ?`).bind(...args, limit).all<DueCheck>();
  return rows.results;
}

export async function insertCheck(db: D1Database, c: DueCheck, now: Date, preis: number | null, rendite: number | null) {
  await db.prepare("INSERT OR IGNORE INTO signal_checks(signal_id,stunden,checked_at,preis,rendite,treffer) VALUES(?,?,?,?,?,?)")
    .bind(c.id, c.stunden, iso(now), preis, rendite, rendite === null ? null : rendite > 0 ? 1 : 0).run();
}

export interface Bilanz { eintraege: number; relevant: number; sonnet: number; signale: number; gesendet: number; kosten: number }

export async function tagesBilanz(db: D1Database, vonIso: string, day: string): Promise<Bilanz> {
  const r = await db.prepare("SELECT"
    + " (SELECT COUNT(*) FROM items WHERE fetched_at>=?) AS eintraege,"
    + " (SELECT COUNT(*) FROM analyses WHERE created_at>=? AND (analysis_json IS NOT NULL"
    + "   OR json_extract(prefilter_json,'$.marktrelevant')=1)) AS relevant,"
    + " (SELECT COUNT(*) FROM analyses WHERE created_at>=? AND analysis_json IS NOT NULL) AS sonnet,"
    + " (SELECT COUNT(*) FROM signals WHERE created_at>=?) AS signale,"
    + " (SELECT COUNT(*) FROM signals WHERE created_at>=? AND gesendet=1) AS gesendet")
    .bind(vonIso, vonIso, vonIso, vonIso, vonIso).first<Omit<Bilanz, "kosten">>();
  return { eintraege: 0, relevant: 0, sonnet: 0, signale: 0, gesendet: 0, ...(r ?? {}), kosten: await costForDay(db, day) };
}
