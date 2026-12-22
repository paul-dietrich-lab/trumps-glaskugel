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

/** Ostersonntag (Gregorianischer Kalender, Verfahren nach Butcher), UTC-Mitternacht. */
function ostern(y: number): number {
  const a = y % 19, b = Math.floor(y / 100), c = y % 100;
  const g = Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3);
  const h = (19 * a + b - Math.floor(b / 4) - g + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const n = h + l - 7 * Math.floor((a + 11 * h + 22 * l) / 451) + 114;
  return Date.UTC(y, Math.floor(n / 31) - 1, (n % 31) + 1);
}

/** Handelsfreie Tage bei LS Exchange und Tradegate (ohne Wochenenden). `date` ist das Berliner Datum. */
export function deFeiertag(date: string): boolean {
  if (["01-01", "05-01", "12-24", "12-25", "12-26", "12-31"].includes(date.slice(5))) return true;
  const abstand = (Date.parse(`${date}T00:00:00Z`) - ostern(Number(date.slice(0, 4)))) / (24 * H);
  return abstand === -2 || abstand === 1; // Karfreitag, Ostermontag
}

/** Boersenfeiertage der NYSE. `date` ist das New Yorker Datum. */
export function usFeiertag(date: string): boolean {
  const t = Date.parse(`${date}T00:00:00Z`);
  const [y, mo, tag] = date.split("-").map(Number);
  const wd = new Date(t).getUTCDay();
  if (t - ostern(y) === -2 * 24 * H) return true; // Karfreitag
  // Feste Tage: am Sonntag wird Montag nachgeholt, am Samstag Freitag vorgezogen (Neujahr nicht).
  const fest = (d: string) => ["01-01", "06-19", "07-04", "12-25"].includes(d);
  const mmdd = (ms: number) => new Date(ms).toISOString().slice(5, 10);
  if (fest(mmdd(t)) || (wd === 1 && fest(mmdd(t - 24 * H)))) return true;
  if (wd === 5 && mo !== 12 && fest(mmdd(t + 24 * H))) return true;
  if (wd === 5 && mo === 12 && tag === 24) return true;
  const woche = Math.ceil(tag / 7);
  if (wd === 1) return ((mo === 1 || mo === 2) && woche === 3) || (mo === 5 && tag > 24) || (mo === 9 && woche === 1);
  return wd === 4 && mo === 11 && woche === 4; // Thanksgiving
}

/** Grobe Handelszeiten, nur fuer die Anzeige in der Nachricht (verkuerzte US-Tage sind nicht beruecksichtigt). */
export function usStatus(d: Date): string {
  const t = local(d, newYorkOffset(d));
  if (t.weekday === 0 || t.weekday === 6) return "US-Börse: Wochenende";
  if (usFeiertag(t.date)) return "US-Börse: Feiertag";
  if (t.minutes >= m(9, 30) && t.minutes < m(16)) return "US-Börse: offen";
  if (t.minutes >= m(4) && t.minutes < m(9, 30)) return "US-Börse: vorbörslich";
  if (t.minutes >= m(16) && t.minutes < m(20)) return "US-Börse: nachbörslich";
  return "US-Börse: geschlossen";
}

const istWerktag = (weekday: number) => weekday >= 1 && weekday <= 5;
/** Am 30.12. schliessen die deutschen Handelsplaetze schon um 14 Uhr. */
const schluss = (date: string, sonst: number) => (date.endsWith("12-30") ? m(14) : sonst);

export function deStatus(d: Date): string {
  const t = berlin(d);
  if (istWerktag(t.weekday) && deFeiertag(t.date)) return "Tradegate/LS: Feiertag";
  if (handelbar(d)) return t.minutes >= m(8) && t.minutes < m(22) ? "Tradegate/LS: offen" : "LS Exchange: offen (breitere Spreads)";
  return "Tradegate/LS: geschlossen";
}

export const marketStatus = (d: Date) => `${usStatus(d)} · ${deStatus(d)}`;

/** Kannst du jetzt handeln? Mo bis Fr 7:30 bis 23:00 Uhr Berliner Zeit (LS Exchange), nicht an deutschen Boersenfeiertagen. */
export function handelbar(d: Date): boolean {
  const t = berlin(d);
  return istWerktag(t.weekday) && !deFeiertag(t.date) && t.minutes >= m(7, 30) && t.minutes < schluss(t.date, m(23));
}

/** Fruehester Zeitpunkt, zu dem du handeln kannst: sofort oder am naechsten Handelstag um 7:30 Uhr. */
export function handelbarAb(d: Date): Date {
  if (handelbar(d)) return d;
  const t = berlin(d);
  let tag = Date.parse(`${t.date}T00:00:00Z`); // Berliner Datum
  if (t.minutes >= m(7, 30)) tag += 24 * H;
  for (;;) {
    const ortszeit = new Date(tag + m(7, 30) * 60_000);
    const start = new Date(ortszeit.getTime() - berlinOffset(ortszeit) * H);
    if (handelbar(start)) return start;
    tag += 24 * H;
  }
}
