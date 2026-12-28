// Kurse ueber die oeffentliche Yahoo-Chart-Schnittstelle (kostenlos, inoffiziell, kann ausfallen).
// Faellt sie aus, kommt das Signal trotzdem, nur ohne Kurs und ohne Eingepreist-Pruefung.

export interface Quote {
  symbol: string; priceAtPost: number | null; priceNow: number | null; movePct: number | null;
  ohneHandelSeit?: Date | null; // gesetzt, wenn seit dem Post noch nicht gehandelt wurde: Zeitpunkt des letzten Kurses
  vorlauf24h?: number | null; // Kursaenderung in den 24 Std. Handel vor dem Post (nur Notiz, kein Einfluss auf den Score)
}

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export function chartParams(ageMs: number): { interval: string; range: string; step: number } {
  const day = 86_400_000;
  if (ageMs < 4 * day) return { interval: "5m", range: "5d", step: 300 };
  if (ageMs < 55 * day) return { interval: "30m", range: "60d", step: 1800 };
  return { interval: "1h", range: "2y", step: 3600 };
}

/** Referenz = letzter Schlusskurs einer Kerze, die vor dem Post schon fertig war. */
export function parseChart(data: any, postTimeSec: number, step: number): { ref: number | null; now: number | null } {
  const r = data?.chart?.result?.[0];
  if (!r) return { ref: null, now: null };
  const ts: number[] = r.timestamp ?? [];
  const closes: (number | null)[] = r.indicators?.quote?.[0]?.close ?? [];
  let ref: number | null = null, first: number | null = null, last: number | null = null;
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (c === null || c === undefined || !Number.isFinite(c)) continue;
    if (first === null) first = c;
    last = c;
    if (ts[i] + step <= postTimeSec) ref = c;
  }
  const meta = Number(r.meta?.regularMarketPrice);
  return { ref: ref ?? first, now: last ?? (Number.isFinite(meta) ? meta : null) };
}

/**
 * Wurde seit dem Post noch nicht gehandelt (Boerse zu)? Dann das Ende der letzten Kerze, sonst null. Eine Bewegung von
 * 0 % heisst dann nicht "noch nicht eingepreist", sondern nur, dass es noch keinen neuen Kurs gibt.
 */
export function ohneHandelSeit(data: any, postTimeSec: number, step: number): Date | null {
  const r = data?.chart?.result?.[0];
  const ts: number[] = r?.timestamp ?? [];
  const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
  for (let i = ts.length - 1; i >= 0; i--) {
    const c = closes[i];
    if (c === null || c === undefined || !Number.isFinite(c)) continue;
    return ts[i] + step <= postTimeSec ? new Date((ts[i] + step) * 1000) : null;
  }
  return null;
}

/**
 * Vorlauf: Aenderung vom letzten Kurs 24 Std. vor dem Referenzkurs bis zum Referenzkurs (letzte fertige Kerze vor dem Post).
 * Bei Posts am Wochenende zaehlen so die letzten 24 Std. vor Handelsschluss.
 */
export function parseVorlauf(data: any, postTimeSec: number, step: number): number | null {
  const r = data?.chart?.result?.[0];
  if (!r) return null;
  const ts: number[] = r.timestamp ?? [];
  const closes: (number | null)[] = r.indicators?.quote?.[0]?.close ?? [];
  let refIdx = -1;
  for (let i = 0; i < ts.length; i++) {
    const c = closes[i];
    if (c !== null && c !== undefined && Number.isFinite(c) && ts[i] + step <= postTimeSec) refIdx = i;
  }
  if (refIdx < 0) return null;
  const grenze = ts[refIdx] - 86_400;
  let vorher: number | null = null;
  for (let i = 0; i < refIdx && ts[i] <= grenze; i++) {
    const c = closes[i];
    if (c !== null && c !== undefined && Number.isFinite(c)) vorher = c;
  }
  const ref = closes[refIdx] as number;
  return vorher ? (ref / vorher - 1) * 100 : null;
}

/**
 * Schlusskurs der ersten Kerze, die ab diesem Zeitpunkt endet (wie im Backtest). War die Boerse zu, ist das der erste
 * Kurs danach. null: Es gab seitdem noch keinen Handel.
 */
export function ersterKursAb(v: { t: number[]; c: number[]; step: number } | null, ab: Date, jetzt: Date): number | null {
  if (!v) return null;
  const i = v.t.findIndex((t) => t + v.step >= ab.getTime() / 1000);
  return i >= 0 && v.t[i] * 1000 < jetzt.getTime() ? v.c[i] : null;
}

export interface Fetcher { (url: string, init?: RequestInit): Promise<Response> }

export class Quotes {
  private cache = new Map<string, Promise<any>>();
  // Pfeilfunktion statt "fetch" direkt: im Worker darf fetch nicht als Methode eines Objekts aufgerufen werden
  constructor(private doFetch: Fetcher = (url, init) => fetch(url, init)) {}

  private chart(symbol: string, p: { interval: string; range: string }): Promise<any> {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}`
      + `?interval=${p.interval}&range=${p.range}&includePrePost=true`;
    if (!this.cache.has(url)) {
      this.cache.set(url, this.doFetch(url, { headers: { "User-Agent": UA }, signal: AbortSignal.timeout(8000) })
        .then((r) => (r.ok ? r.json() : null))
        .catch(() => null));
    }
    return this.cache.get(url)!;
  }

  async quote(symbol: string, postTime: Date, now = new Date()): Promise<Quote> {
    const p = chartParams(now.getTime() - postTime.getTime());
    const data = await this.chart(symbol, p);
    const { ref, now: last } = parseChart(data, postTime.getTime() / 1000, p.step);
    const move = ref && last ? (last / ref - 1) * 100 : null;
    return { symbol, priceAtPost: ref, priceNow: last, movePct: move, vorlauf24h: parseVorlauf(data, postTime.getTime() / 1000, p.step),
      ohneHandelSeit: ohneHandelSeit(data, postTime.getTime() / 1000, p.step) };
  }

  /** Kursverlauf seit einem Zeitpunkt (5-Minuten-Kerzen bis 4 Tage, danach 30 Minuten), fuer das Papier-Depot. */
  async verlauf(symbol: string, seit: Date, now = new Date()): Promise<{ t: number[]; c: number[]; step: number } | null> {
    const p = chartParams(now.getTime() - seit.getTime());
    const r = (await this.chart(symbol, p))?.chart?.result?.[0];
    if (!r?.timestamp) return null;
    const closes: (number | null)[] = r.indicators?.quote?.[0]?.close ?? [];
    const t: number[] = [], c: number[] = [];
    r.timestamp.forEach((ts: number, i: number) => {
      const x = closes[i];
      if (x !== null && x !== undefined && Number.isFinite(x)) { t.push(ts); c.push(x); }
    });
    return { t, c, step: p.step };
  }

  async priceNow(symbol: string): Promise<number | null> {
    const { now } = parseChart(await this.chart(symbol, { interval: "15m", range: "5d" }), 0, 900);
    return now;
  }
}
