// Kurse ueber die oeffentliche Yahoo-Chart-Schnittstelle (kostenlos, inoffiziell, kann ausfallen).
// Faellt sie aus, kommt das Signal trotzdem, nur ohne Kurs und ohne Eingepreist-Pruefung.

export interface Quote { symbol: string; priceAtPost: number | null; priceNow: number | null; movePct: number | null }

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
    const { ref, now: last } = parseChart(await this.chart(symbol, p), postTime.getTime() / 1000, p.step);
    const move = ref && last ? (last / ref - 1) * 100 : null;
    return { symbol, priceAtPost: ref, priceNow: last, movePct: move };
  }

  async priceNow(symbol: string): Promise<number | null> {
    const { now } = parseChart(await this.chart(symbol, { interval: "15m", range: "5d" }), 0, 900);
    return now;
  }
}
