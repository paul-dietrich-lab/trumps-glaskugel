// Zeitzonen ohne Intl: Sommerzeit-Regeln fuer EU und USA, damit es im Worker sicher und billig ist.

const H = 3600_000;

function lastSundayUtc(year: number, month: number): number {
  const d = new Date(Date.UTC(year, month + 1, 0)); // letzter Tag des Monats
  return Date.UTC(year, month, d.getUTCDate() - d.getUTCDay());
}

function nthSundayUtc(year: number, month: number, n: number): number {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return Date.UTC(year, month, 1 + ((7 - first) % 7) + 7 * (n - 1));
}

/** Stunden-Versatz Berlin zu UTC (+1 Winter, +2 Sommer). Umstellung jeweils 01:00 UTC. */
export function berlinOffset(d: Date): number {
  const y = d.getUTCFullYear();
  const start = lastSundayUtc(y, 2) + 1 * H;
  const end = lastSundayUtc(y, 9) + 1 * H;
  return d.getTime() >= start && d.getTime() < end ? 2 : 1;
}

/** Stunden-Versatz New York zu UTC (-5 Winter, -4 Sommer). Umstellung 2 Uhr Ortszeit. */
export function newYorkOffset(d: Date): number {
  const y = d.getUTCFullYear();
  const start = nthSundayUtc(y, 2, 2) + 7 * H; // 2. Sonntag im Maerz, 02:00 EST
  const end = nthSundayUtc(y, 10, 1) + 6 * H; // 1. Sonntag im November, 02:00 EDT
  return d.getTime() >= start && d.getTime() < end ? -4 : -5;
}

export interface Local { weekday: number; minutes: number; date: string; hhmm: string; ddmm: string }

export function local(d: Date, offset: number): Local {
  const t = new Date(d.getTime() + offset * H);
  const p = (n: number) => String(n).padStart(2, "0");
  return {
    weekday: t.getUTCDay(), // 0 = Sonntag
    minutes: t.getUTCHours() * 60 + t.getUTCMinutes(),
    date: `${t.getUTCFullYear()}-${p(t.getUTCMonth() + 1)}-${p(t.getUTCDate())}`,
    hhmm: `${p(t.getUTCHours())}:${p(t.getUTCMinutes())}`,
    ddmm: `${p(t.getUTCDate())}.${p(t.getUTCMonth() + 1)}.`,
  };
}

export const berlin = (d: Date) => local(d, berlinOffset(d));
export const berlinDay = (d: Date) => berlin(d).date;

const m = (h: number, min = 0) => h * 60 + min;

/** Grobe Handelszeiten ohne Feiertage, nur fuer die Anzeige in der Nachricht. */
export function usStatus(d: Date): string {
  const t = local(d, newYorkOffset(d));
  if (t.weekday === 0 || t.weekday === 6) return "US-Börse: Wochenende";
  if (t.minutes >= m(9, 30) && t.minutes < m(16)) return "US-Börse: offen";
  if (t.minutes >= m(4) && t.minutes < m(9, 30)) return "US-Börse: vorbörslich";
  if (t.minutes >= m(16) && t.minutes < m(20)) return "US-Börse: nachbörslich";
  return "US-Börse: geschlossen";
}

export function deStatus(d: Date): string {
  const t = berlin(d);
  const werktag = t.weekday >= 1 && t.weekday <= 5;
  if (werktag && t.minutes >= m(8) && t.minutes < m(22)) return "Tradegate/LS: offen";
  if (werktag && ((t.minutes >= m(7, 30) && t.minutes < m(8)) || (t.minutes >= m(22) && t.minutes < m(23))))
    return "LS Exchange: offen (breitere Spreads)";
  return "Tradegate/LS: geschlossen";
}

export const marketStatus = (d: Date) => `${usStatus(d)} · ${deStatus(d)}`;

/**
 * Fruehester Zeitpunkt, zu dem du handeln kannst: Mo bis Fr 7:30 bis 23:00 Uhr Berliner Zeit (LS Exchange, ohne Feiertage).
 * Ausserhalb davon der naechste Werktag um 7:30 Uhr.
 */
export function handelbarAb(d: Date): Date {
  const t = berlin(d);
  const werktag = (w: number) => w >= 1 && w <= 5;
  if (werktag(t.weekday) && t.minutes >= m(7, 30) && t.minutes < m(23)) return d;
  let tag = Date.parse(`${t.date}T00:00:00Z`); // Berliner Datum
  let wd = t.weekday;
  if (!(werktag(wd) && t.minutes < m(7, 30))) { tag += 24 * H; wd = (wd + 1) % 7; }
  while (!werktag(wd)) { tag += 24 * H; wd = (wd + 1) % 7; }
  const ortszeit = new Date(tag + m(7, 30) * 60_000);
  return new Date(ortszeit.getTime() - berlinOffset(ortszeit) * H);
}
