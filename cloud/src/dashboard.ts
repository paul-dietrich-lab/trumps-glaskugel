// Dashboard fuers Handy: eine schlichte HTML-Seite ohne Skripte, direkt aus der Datenbank.
// Zeigt nur oeffentliche Posts, Claude-Einschaetzungen, Kurse und Kosten. Keine Schluessel, keine persoenlichen Daten.
import { depotStand, getState, tagesBilanz, type Bilanz, type DepotStand } from "./db";
import { DEPOT } from "./depot";
import { deNum, dePct, esc } from "./telegram";
import { nurMedien } from "./text";
import { berlin, berlinOffset } from "./time";

export interface DashPost { source: string; published_at: string; text: string; url: string; status: string; grund: string | null }
export interface DashBeob {
  published_at: string; text: string; url: string; symbol: string; name: string | null; richtung: string; horizont: string | null;
  score: number; vorlauf_24h: number | null; warnung_eingepreist: number | null; r1: number | null; r24: number | null; r120: number | null;
}
export interface PapierWert { n: number; treffer: number; schnitt: number | null }
export interface PapierZeile { gruppe: string; werte: [PapierWert, PapierWert, PapierWert] } // nach 1 Std., 1 Tag, 5 Tagen
export interface DashPosition {
  symbol: string; name: string | null; status: string; grund: string | null; eroeffnet_at: string; einstieg: number; stop: number; ziel: number;
  bis: string; geschlossen_at: string | null; ausstieg: number | null; rendite: number | null; ergebnis_eur: number | null;
  einsatz_eur: number; letzter_kurs: number | null; gesendet: number; einstieg_bestaetigt: number;
}
export interface Quelle { name: string; ok: string | null; neuester: string | null }

export interface DashDaten {
  letzterLauf: string | null; beobachten: boolean; quellen: Quelle[]; heute: Bilanz; beobachtungen7: number;
  tageslimit: number; monatKosten: number; monatBudget: number; stopProzent: number; zielFaktor: number;
  papier: PapierZeile[]; beobachtungen: DashBeob[]; posts: DashPost[];
  depot: DepotStand; depotAlle: DepotStand; positionen: DashPosition[];
}

const QUELLEN: [string, string][] = [["truthsocial", "Truth Social"], ["whitehouse", "Weißes Haus"], ["federal_register", "Federal Register"]];
const STUNDEN = [1, 24, 120] as const;

/** Alle Zahlen fuer die Seite in wenigen Datenbank-Abfragen. */
export async function ladeDashboard(db: D1Database, now: Date, o: { beobachten: boolean; tageslimit: number; monatBudget: number; stopProzent?: number; zielFaktor?: number }): Promise<DashDaten> {
  const t = berlin(now);
  const mitternacht = new Date(Date.parse(`${t.date}T00:00:00Z`) - berlinOffset(now) * 3600_000).toISOString();
  const papierSql = (bedingung: string) => db.prepare("SELECT c.stunden AS h, COUNT(*) AS n, COALESCE(SUM(c.treffer),0) AS treffer,"
    + " AVG(c.rendite) AS schnitt FROM signal_checks c JOIN signals s ON s.id=c.signal_id"
    + ` WHERE c.rendite IS NOT NULL AND ${bedingung} GROUP BY c.stunden`);
  const rendite = (h: number) => `(SELECT c.rendite FROM signal_checks c WHERE c.signal_id=s.id AND c.stunden=${h})`;
  const [papGes, papAlle, papWarn, papOhne, beob, posts, neueste, monat, sieben, positionen] = await db.batch([
    papierSql("s.gesendet=1"),
    papierSql("1=1"),
    papierSql("s.warnung_eingepreist=1"),
    papierSql("s.warnung_eingepreist=0"),
    db.prepare("SELECT i.published_at, i.text, i.url, s.symbol, s.name, s.richtung, s.horizont, s.score, s.vorlauf_24h,"
      + ` s.warnung_eingepreist, ${rendite(1)} AS r1, ${rendite(24)} AS r24, ${rendite(120)} AS r120`
      + " FROM signals s JOIN items i ON i.id=s.item_id WHERE s.gesendet=1 ORDER BY s.id DESC LIMIT 20"),
    db.prepare("SELECT i.source, i.published_at, substr(i.text,1,600) AS text, i.url, i.status,"
      + " (SELECT json_extract(a.prefilter_json,'$.grund') FROM analyses a WHERE a.item_id=i.id ORDER BY a.id DESC LIMIT 1) AS grund"
      + " FROM items i WHERE i.status NOT IN ('uebersprungen','test') ORDER BY i.published_at DESC LIMIT 25"),
    db.prepare("SELECT source, MAX(published_at) AS p FROM items GROUP BY source"),
    db.prepare("SELECT COALESCE(SUM(cost_eur),0) AS s FROM api_costs WHERE day>=?").bind(`${t.date.slice(0, 7)}-01`),
    db.prepare("SELECT COUNT(*) AS n FROM signals WHERE gesendet=1 AND created_at>=?").bind(new Date(now.getTime() - 7 * 86_400_000).toISOString()),
    db.prepare("SELECT d.symbol, s.name, d.status, d.grund, d.eroeffnet_at, d.einstieg, d.stop, d.ziel, d.bis, d.geschlossen_at, d.ausstieg,"
      + " d.rendite, d.ergebnis_eur, d.einsatz_eur, d.letzter_kurs, s.gesendet, d.einstieg_bestaetigt FROM depot d JOIN signals s ON s.id=d.signal_id"
      + " WHERE d.status<>'ohne_kurse' ORDER BY d.status='offen' DESC, d.id DESC LIMIT 20"),
  ]) as D1Result<any>[];

  const papier = (gruppe: string, r: D1Result<any>): PapierZeile => ({
    gruppe,
    werte: STUNDEN.map((h) => {
      const z = r.results.find((x) => Number(x.h) === h);
      return z ? { n: Number(z.n), treffer: Number(z.treffer), schnitt: z.schnitt === null ? null : Number(z.schnitt) } : { n: 0, treffer: 0, schnitt: null };
    }) as PapierZeile["werte"],
  });
  const neu = Object.fromEntries(neueste.results.map((r) => [r.source, r.p as string]));
  const quellen: Quelle[] = [];
  for (const [key, name] of QUELLEN) quellen.push({ name, ok: await getState(db, `ok_${key}`), neuester: neu[key] ?? null });

  return {
    letzterLauf: await getState(db, "letzter_lauf"),
    beobachten: o.beobachten,
    quellen,
    heute: await tagesBilanz(db, mitternacht, t.date),
    beobachtungen7: Number(sieben.results[0]?.n ?? 0),
    tageslimit: o.tageslimit,
    monatKosten: Number(monat.results[0]?.s ?? 0),
    monatBudget: o.monatBudget,
    stopProzent: o.stopProzent ?? 4,
    zielFaktor: o.zielFaktor ?? 2,
    papier: [
      papier(o.beobachten ? "Gemeldet" : "Gesendet", papGes),
      papier("Alle Sonnet-Werte", papAlle),
      papier("mit Warnung „eingepreist“", papWarn),
      papier("ohne diese Warnung", papOhne),
    ],
    beobachtungen: beob.results as DashBeob[],
    posts: posts.results as DashPost[],
    depot: await depotStand(db, true),
    depotAlle: await depotStand(db),
    positionen: positionen.results as DashPosition[],
  };
}

// ---------- Darstellung ----------

const STATUS_TEXT: Record<string, string> = {
  neu: "wartet", irrelevant: "nicht marktrelevant", kein_kandidat: "relevant, kein Kandidat", analysiert: "genau geprüft",
  alt: "zu alt", fehler: "Fehler", limit: "Tageslimit", abgelehnt: "abgelehnt", in_arbeit: "in Arbeit",
  wartet_bild: "wartet auf Bild",
};
const QUELLE_TEXT: Record<string, string> = Object.fromEntries(QUELLEN);
const HORIZONT: Record<string, string> = { stunden: "Stunden", "1_tag": "1 Tag", mehrere_tage: "mehrere Tage", wochen: "Wochen" };

const zeit = (iso: string | null) => {
  if (!iso) return "–";
  const b = berlin(new Date(iso));
  return `${b.ddmm} ${b.hhmm}`;
};
const vorMin = (iso: string | null, now: Date) => (iso ? Math.max(0, Math.round((now.getTime() - Date.parse(iso)) / 60_000)) : null);
const alterText = (min: number | null) =>
  min === null ? "nie" : min < 90 ? `vor ${min} Min.` : min < 48 * 60 ? `vor ${Math.round(min / 60)} Std.` : `vor ${Math.round(min / 1440)} Tagen`;
const kurz = (s: string, n: number) => {
  const t = s.split(/\s+/).join(" ");
  return t.length > n ? `${Array.from(t).slice(0, n).join("")}…` : t;
};
const euro = (x: number, stellen = 2) => `${deNum(x, stellen)}\u00a0€`;
/** Prozent mit geschuetztem Leerzeichen; Werte, die gerundet null sind, ohne Vorzeichen. */
const pct = (x: number | null) => (x !== null && Math.abs(x) < 0.05 ? "±0,0\u00a0%" : dePct(x).replace(" %", "\u00a0%"));

/** Euro mit Vorzeichen fuer Gewinn und Verlust. */
const euroPm = (x: number) => {
  const v = Math.round(x * 100) / 100;
  return `${v > 0 ? "+" : v < 0 ? "−" : "±"}${deNum(Math.abs(v), 2)}\u00a0€`;
};
/** Kurs mit passender Genauigkeit (Devisen brauchen mehr Stellen). */
const kurs = (x: number | null, bezug: number) => (x === null || x === undefined ? "–" : deNum(x, Math.abs(bezug) < 5 ? 4 : 2));
const GRUND: Record<string, [string, string]> = {
  ziel: ["gut", "✓ Ziel erreicht"], stop: ["schlecht", "✗ Stop ausgelöst"], zeit: ["", "Haltedauer vorbei"],
};

/** Offene Position: Wert zum letzten Kurs nach Spread und beiden Gebuehren (wie beim Verkauf). */
function offenErgebnis(p: DashPosition): { rendite: number; eur: number } | null {
  if (p.letzter_kurs === null || p.letzter_kurs === undefined) return null;
  const rendite = (p.letzter_kurs / p.einstieg - 1) * 100;
  return { rendite, eur: p.einsatz_eur * ((rendite - DEPOT.spreadProzent) / 100) - 2 * DEPOT.gebuehrProOrderEur };
}

function positionZeile(p: DashPosition): string {
  const offen = p.status === "offen";
  const e = offen ? (p.einstieg_bestaetigt ? offenErgebnis(p) : null) : p.rendite === null ? null : { rendite: p.rendite, eur: p.ergebnis_eur ?? 0 };
  const wartet = offen && !p.einstieg_bestaetigt;
  const [klasse, text] = wartet ? ["", "Kauf beim ersten handelbaren Kurs"] : offen ? ["", `offen bis ${zeit(p.bis)}`] : GRUND[p.grund ?? ""] ?? ["", p.grund ?? "geschlossen"];
  const chip = klasse ? `<span class="chip"><span class="${klasse}">${text.slice(0, 1)}</span>${esc(text.slice(1))}</span>` : `<span class="chip">${esc(text)}</span>`;
  const stand = e ? `${euroPm(e.eur)} <span class="neben">(${pct(e.rendite)})</span>` : "–";
  return `<li>
      <div class="kopfzeile"><b>${esc(p.symbol)}</b>${p.name ? ` <span class="neben">${esc(p.name)}</span>` : ""} ${chip}${p.gesendet ? ` <span class="chip">gemeldet</span>` : ""}</div>
      <div class="werte breit">
        <div><span class="neben">${wartet ? `Kurs bei Analyse ${zeit(p.eroeffnet_at)}` : `Kauf ${zeit(p.eroeffnet_at)}`}</span><br><span class="zahl">${kurs(p.einstieg, p.einstieg)}</span></div>
        <div><span class="neben">Stop / Ziel</span><br><span class="zahl">${kurs(p.stop, p.einstieg)} / ${kurs(p.ziel, p.einstieg)}</span></div>
        <div><span class="neben">${offen ? "letzter Kurs" : `Verkauf ${zeit(p.geschlossen_at)}`}</span><br>
          <span class="zahl">${kurs(offen ? p.letzter_kurs : p.ausstieg, p.einstieg)}</span></div>
        <div><span class="neben">${offen ? "Stand jetzt" : "Ergebnis"}</span><br><span class="zahl">${stand}</span></div>
      </div>
    </li>`;
}

/** Rendite in Signalrichtung: Zeichen + Wert in Textfarbe, Haken/Kreuz in Statusfarbe. */
function rendite(label: string, r: number | null): string {
  const wert = r === null || r === undefined
    ? `<span class="leer">offen</span>`
    : `<span class="${r > 0 ? "gut" : "schlecht"}" aria-label="${r > 0 ? "richtig" : "falsch"}">${r > 0 ? "✓" : "✗"}</span> ${pct(r)}`;
  return `<div><span class="neben">${label}</span><br><span class="zahl">${wert}</span></div>`;
}

function papierZelle(w: PapierWert): string {
  if (!w.n) return `<td class="zahl leer">–</td>`;
  return `<td class="zahl">${w.treffer} von ${w.n}<br><span class="neben">Ø ${pct(w.schnitt)}</span></td>`;
}

export function renderDashboard(d: DashDaten, now: Date): string {
  const laufMin = vorMin(d.letzterLauf, now);
  const laeuft = laufMin !== null && laufMin <= 10;
  const gemeldet = d.papier[0].werte[1];
  const anteil = d.monatBudget > 0 ? Math.min(1, d.monatKosten / d.monatBudget) : 0;
  const knapp = anteil >= 0.8;

  const quellenZeilen = d.quellen.map((q) => {
    const m = vorMin(q.ok, now);
    const ok = m !== null && m <= 180;
    return `<tr><td>${esc(q.name)}</td><td><span class="${ok ? "gut" : "warn"}">${ok ? "●" : "▲"}</span> ${ok ? "erreichbar" : "gestört"}`
      + ` <span class="neben">(${alterText(m)})</span></td><td class="zahl">${zeit(q.neuester)}</td></tr>`;
  }).join("");

  // Ein Post loest oft mehrere Werte aus (z. B. Brent und WTI): pro Post ein Block, darin je Wert eine Zeile.
  const gruppen: DashBeob[][] = [];
  for (const b of d.beobachtungen) {
    const letzte = gruppen[gruppen.length - 1];
    if (letzte && letzte[0].url === b.url && letzte[0].published_at === b.published_at) letzte.push(b);
    else gruppen.push([b]);
  }
  const wertZeile = (b: DashBeob) => `<div class="wert-block">
        <div class="kopfzeile"><b>${esc(b.symbol)}</b>${b.name ? ` <span class="neben">${esc(b.name)}</span>` : ""}
          <span class="chip">${b.richtung === "steigt" ? "steigt" : "fällt"} · ${esc(HORIZONT[b.horizont ?? ""] ?? b.horizont ?? "")} · Score ${deNum(b.score, 0)}</span></div>
        <div class="werte">
          <div><span class="neben">24 Std. davor</span><br><span class="zahl">${b.vorlauf_24h === null ? "–" : pct(b.vorlauf_24h)}</span></div>
          <div><span class="neben">Sonnet: eingepreist?</span><br>${b.warnung_eingepreist === 1 ? `<span class="warn">▲</span> ja` : b.warnung_eingepreist === 0 ? "nein" : "–"}</div>
          ${rendite("nach 1 Std.", b.r1)}${rendite("nach 1 Tag", b.r24)}${rendite("nach 5 Tagen", b.r120)}
        </div>
      </div>`;
  const beobZeilen = gruppen.length
    ? gruppen.map((g) => `<li>
        <div class="text"><span class="neben">${zeit(g[0].published_at)}</span> <a href="${esc(g[0].url)}" rel="noreferrer">${esc(nurMedien(g[0].text) ?? (kurz(g[0].text, 160) || "(nur Bild oder Link)"))}</a></div>
        ${g.map(wertZeile).join("")}
      </li>`).join("")
    : `<li class="leer">Noch keine Beobachtung gemeldet. Sie erscheinen hier, sobald Sonnet einen Wert ab Score 60 findet.</li>`;

  const postZeilen = d.posts.map((p) => `<li>
      <div class="kopfzeile"><span class="neben">${zeit(p.published_at)} · ${esc(QUELLE_TEXT[p.source] ?? p.source)}</span>
        <span class="chip">${esc(STATUS_TEXT[p.status] ?? p.status)}</span></div>
      <div class="text"><a href="${esc(p.url)}" rel="noreferrer">${esc(nurMedien(p.text) ?? (kurz(p.text, 200) || "(nur Bild oder Link)"))}</a></div>
      ${p.grund ? `<div class="neben">Haiku: ${esc(kurz(String(p.grund), 160))}</div>` : ""}
    </li>`).join("");

  const depotKpis = (titel: string, dp: DepotStand) => {
    const zeitAus = Math.max(0, dp.geschlossen - dp.stops - dp.ziele);
    return `<h3>${titel}</h3>
  <div class="kpis drei">
    <div class="kpi"><div class="label">Geschlossen</div><div class="wert zahl">${euroPm(dp.summeEur)}</div>
      <div class="neben">${dp.geschlossen}× · Ziel ${dp.ziele} · Stop ${dp.stops} · Zeit ${zeitAus}</div></div>
    <div class="kpi"><div class="label">Offen</div><div class="wert zahl">${dp.offen}</div>
      <div class="neben">${dp.offen ? `jetzt ${euroPm(dp.offenEur)}` : "keine"}</div></div>
    <div class="kpi"><div class="label">Gesamt</div><div class="wert zahl">${euroPm(dp.summeEur + dp.offenEur)}</div>
      <div class="neben">nach Gebühren</div></div>
  </div>`;
  };
  const depotZeilen = d.positionen.length
    ? d.positionen.map(positionZeile).join("")
    : `<li class="leer">Noch keine Position. Beim nächsten Wert „steigt“ von Sonnet kauft das Depot virtuell für ${euro(DEPOT.einsatzEur, 0)}.</li>`;

  const papierZeilen = d.papier.map((z, i) => `<tr${i >= 2 ? ' class="unter"' : ""}><td>${esc(z.gruppe)}</td>${z.werte.map(papierZelle).join("")}</tr>`).join("");

  return `<!DOCTYPE html>
<html lang="de">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<meta http-equiv="refresh" content="300">
<title>Trumps Glaskugel</title>
<style>
.viz-root{color-scheme:light;--page:#f9f9f9;--surface:#ffffff;--ink:#191919;--ink2:#666666;--grid:#e7e7e7;--border:rgba(11,11,11,.10);
  --accent:#257de0;--track:#cce3fd;--good:#0aac23;--goodtext:#006c10;--warning:#fbb315;--critical:#dc3c3d;--chip:#efefef}
@media (prefers-color-scheme:dark){:root:where(:not([data-theme="light"])) .viz-root{color-scheme:dark;--page:#0b0b0b;--surface:#191919;--ink:#efefef;
  --ink2:#9c9c9c;--grid:#303030;--border:rgba(255,255,255,.10);--accent:#338ced;--track:#0e3d7e;--goodtext:#53c556;--chip:#2a2a2a}}
:root[data-theme="dark"] .viz-root{color-scheme:dark;--page:#0b0b0b;--surface:#191919;--ink:#efefef;--ink2:#9c9c9c;--grid:#303030;
  --border:rgba(255,255,255,.10);--accent:#338ced;--track:#0e3d7e;--goodtext:#53c556;--chip:#2a2a2a}
*{box-sizing:border-box}
body{margin:0}
.viz-root{background:var(--page);color:var(--ink);font:15px/1.45 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;min-height:100vh;padding:16px}
main{max-width:1080px;margin:0 auto;display:grid;gap:16px}
header h1{font-size:20px;margin:0 0 4px}
.neben{color:var(--ink2);font-size:13px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}
.chip{display:inline-block;background:var(--chip);border-radius:999px;padding:2px 10px;font-size:13px;white-space:nowrap}
.karte{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:16px;min-width:0}
.karte h2{font-size:15px;margin:0 0 10px}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px}
.kpi .label{color:var(--ink2);font-size:13px}
.kpi .wert{font-size:24px;font-weight:600;margin-top:2px}
.held{display:grid;grid-template-columns:auto 1fr;gap:4px 20px;align-items:end}
.held .wert{font-size:48px;font-weight:600;line-height:1}
.meter{height:8px;border-radius:999px;background:var(--track);margin-top:8px;overflow:hidden}
.meter span{display:block;height:100%;border-radius:999px;background:var(--accent)}
.meter.knapp span{background:var(--warning)}
.tabelle{overflow-x:auto}
table{border-collapse:collapse;width:100%;font-size:14px}
th{color:var(--ink2);font-weight:500;text-align:left;font-size:13px;padding:6px 8px;border-bottom:1px solid var(--grid);white-space:nowrap}
td{padding:8px;border-bottom:1px solid var(--grid);vertical-align:top}
tr:last-child td{border-bottom:0}
td.zahl,th.zahl{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
td.leer{color:var(--ink2)}
tr.unter td:first-child{padding-left:20px;color:var(--ink2)}
a{color:inherit;text-decoration:underline;text-decoration-color:var(--grid);text-underline-offset:2px}
a:hover{text-decoration-color:var(--ink2)}
.gut{color:var(--good)}
.schlecht{color:var(--critical)}
.warn{color:var(--warning)}
.ok{color:var(--goodtext)}
.hinweis{font-size:13px;color:var(--ink2)}
.backtest p{margin:6px 0}
.liste{list-style:none;margin:0;padding:0}
.liste>li{padding:12px 0;border-bottom:1px solid var(--grid);display:grid;gap:6px}
.liste>li:first-child{padding-top:0}
.liste>li:last-child{border-bottom:0;padding-bottom:0}
.liste>li.leer{color:var(--ink2)}
.kopfzeile{display:flex;flex-wrap:wrap;align-items:center;gap:6px 10px}
.text{overflow-wrap:anywhere}
.werte{display:grid;grid-template-columns:repeat(auto-fit,minmax(96px,1fr));gap:8px;font-size:14px}
.zahl{font-variant-numeric:tabular-nums}
.wert-block{display:grid;gap:6px;padding:8px 0 0 12px;border-left:2px solid var(--grid)}
.kpis.drei{grid-template-columns:repeat(3,minmax(0,1fr));margin-bottom:16px}
.karte h3{font-size:13px;font-weight:500;color:var(--ink2);margin:0 0 6px}
.kpis.drei .wert{font-size:20px;white-space:nowrap}
.werte.breit{grid-template-columns:repeat(auto-fit,minmax(140px,1fr))}
.liste.depot{border-top:1px solid var(--grid);padding-top:12px}
</style>
</head>
<body>
<div class="viz-root">
<main>
<header>
  <h1>Trumps Glaskugel</h1>
  <div class="neben">Stand ${zeit(now.toISOString())} Uhr · aktualisiert sich alle 5 Minuten</div>
  <div class="chips">
    <span class="chip"><span class="${laeuft ? "gut" : "schlecht"}">${laeuft ? "●" : "■"}</span> ${laeuft ? "läuft" : "kein Lauf seit über 10 Min."} · letzter Lauf ${alterText(laufMin)}</span>
    <span class="chip">${d.beobachten ? "Modus: nur Beobachtung, keine Kaufsignale" : "Modus: Signale mit Kaufvorschlag"}</span>
  </div>
</header>

<section class="karte" aria-label="Papier-Bilanz">
  <div class="held">
    <div>
      <div class="neben">Papier-Bilanz nach 1 Tag</div>
      <div class="wert">${gemeldet.n ? `${gemeldet.treffer} von ${gemeldet.n}` : "–"}</div>
    </div>
    <div class="neben">${gemeldet.n
      ? `gemeldete Werte lagen richtig · Ø ${pct(gemeldet.schnitt)} je Wert in Signalrichtung`
      : "Noch keine Ergebnisse. Jeder gemeldete Wert wird 1 Std., 1 Tag und 5 Tage nach der Meldung geprüft."}</div>
  </div>
</section>

<section class="kpis" aria-label="Kennzahlen">
  <div class="karte kpi"><div class="label">Neue Einträge heute</div><div class="wert">${d.heute.eintraege}</div>
    <div class="neben">${d.heute.relevant} marktrelevant · ${d.heute.sonnet} genau geprüft</div></div>
  <div class="karte kpi"><div class="label">Beobachtungen</div><div class="wert">${d.heute.gesendet}</div>
    <div class="neben">heute · ${d.beobachtungen7} in 7 Tagen</div></div>
  <div class="karte kpi"><div class="label">Claude-Kosten heute</div><div class="wert">${euro(d.heute.kosten, 3)}</div>
    <div class="neben">Tageslimit ${euro(d.tageslimit)}</div></div>
  <div class="karte kpi"><div class="label">Claude-Kosten diesen Monat</div><div class="wert">${euro(d.monatKosten)}</div>
    <div class="meter${knapp ? " knapp" : ""}" role="img" aria-label="${Math.round(anteil * 100)} Prozent des Monatsbudgets"><span style="width:${(anteil * 100).toFixed(1)}%"></span></div>
    <div class="neben">${knapp ? '<span class="warn">▲</span> fast erreicht · ' : ""}von ${euro(d.monatBudget)} Monatsbudget</div></div>
</section>

<section class="karte" aria-label="Papier-Depot">
  <h2>Papier-Depot</h2>
  ${depotKpis(d.beobachten ? "Gemeldete Werte (Score ab 60)" : "Gesendete Signale (Score ab 60)", d.depot)}
  ${depotKpis("Schatten-Depot: alle Sonnet-Werte", d.depotAlle)}
  <ul class="liste depot">${depotZeilen}</ul>
  <p class="hinweis">Kein echtes Geld. Für jeden Wert „steigt“, den Sonnet nennt, ein virtueller Kauf für ${euro(DEPOT.einsatzEur, 0)} zum ersten Kurs, zu dem du hättest handeln können
    (Mo bis Fr 7:30 bis 23:00 Uhr wie bei LS Exchange, nachts und an Feiertagen also erst am nächsten Handelstag; das gilt auch für den Verkauf),
    auch unter Score 60 (Schatten-Depot, ohne Telegram). Stop −${deNum(d.stopProzent, 1)} %, Ziel +${deNum(d.stopProzent * d.zielFaktor, 1)} %, sonst Verkauf nach der Haltedauer
    (Stunden 4 Std., 1 Tag, mehrere Tage 3 Tage, Wochen 5 Tage). Pro Order ${euro(DEPOT.gebuehrProOrderEur, 0)} Gebühr und ${deNum(DEPOT.spreadProzent, 1)} % Spread, wie im Backtest.
    „Fällt“ wird nicht gehandelt (dafür bräuchte es Hebelprodukte). Werte ohne Kurse bei Yahoo werden aussortiert.</p>
</section>

<section class="karte" aria-label="Beobachtungen">
  <h2>Letzte Beobachtungen</h2>
  <ul class="liste">${beobZeilen}</ul>
  <p class="hinweis">Rendite in Signalrichtung: ✓ = lag richtig, ✗ = lag falsch. „24 Std. davor“ ist der Kurslauf vor dem Post, nur als Notiz.</p>
</section>

<section class="karte" aria-label="Papier-Bilanz nach Gruppen">
  <h2>Papier-Bilanz nach Gruppen</h2>
  <div class="tabelle"><table>
    <thead><tr><th>Gruppe</th><th class="zahl">1 Std.</th><th class="zahl">1 Tag</th><th class="zahl">5 Tage</th></tr></thead>
    <tbody>${papierZeilen}</tbody>
  </table></div>
  <p class="hinweis">„x von y“ = so viele Werte lagen in der vorhergesagten Richtung. Unter etwa 30 Werten ist das noch Zufall.</p>
</section>

<section class="karte" aria-label="Letzte Posts">
  <h2>Letzte Einträge</h2>
  <ul class="liste">${postZeilen || `<li class="leer">Noch keine Einträge.</li>`}</ul>
</section>

<section class="karte" aria-label="Quellen">
  <h2>Quellen</h2>
  <div class="tabelle"><table>
    <thead><tr><th>Quelle</th><th>Abruf</th><th class="zahl">neuester Eintrag</th></tr></thead>
    <tbody>${quellenZeilen}</tbody>
  </table></div>
</section>

<section class="karte backtest" aria-label="Backtest">
  <h2>Backtest Juli bis November 2026</h2>
  <p>4.075 Truth-Social-Posts, 11 Signale ab Score 60. Nach 1 Tag lagen 3 von 11 richtig, im Schnitt −1,8 % und damit schlechter als der S&amp;P 500.
    Eine Test-Strategie mit je 1.000 € hätte −313 € ergeben. Alle 225 von Sonnet genannten Werte zusammen: etwa 50 % Treffer, also Zufall.</p>
  <p class="hinweis">Deshalb laufen die Meldungen seit 09.12.2026 nur als Beobachtung. Mehr Fälle bringt nur der Live-Betrieb.</p>
</section>

<p class="hinweis">Nur zur Beobachtung, keine Anlageberatung. Quellen: Truth Social (über trumpstruth.org), Weißes Haus, Federal Register; Kurse von Yahoo, ohne Gewähr.</p>
</main>
</div>
</body>
</html>`;
}

