import { describe, expect, it } from "vitest";
import { ladeDashboard, renderDashboard } from "../src/dashboard";
import { aktualisierePosition, insertAnalysis, insertCheck, insertItems, insertSignals, markSent, oeffnePosition, setState } from "../src/db";
import { neuePosition } from "../src/depot";
import type { Item } from "../src/sources";
import { makeD1 } from "./d1shim";

const NOW = new Date("2026-12-09T18:00:00Z"); // 19:00 Berlin
const item = (id: string, text: string, published: string): Item => ({
  source: "truthsocial", externalId: id, publishedAt: published, text, url: `https://x.test/${id}`, kind: "post", imageUrls: [],
});

async function befuellt() {
  const db = makeD1();
  await insertItems(db, [
    { item: item("1", "Huge <b>tariffs</b> on steel & aluminum!", "2026-12-09T15:00:00Z"), status: "analysiert" },
    { item: item("2", "Football tonight", "2026-12-09T16:00:00Z"), status: "irrelevant" },
    { item: item("3", "Alte Sache", "2026-12-08T07:00:00Z"), status: "uebersprungen" },
  ], new Date("2026-12-09T16:05:00Z"));
  await insertAnalysis(db, 2, new Date("2026-12-09T16:06:00Z"), { marktrelevant: false, grund: "Sport, kein Marktbezug" }, null, "haiku", 100);
  await insertAnalysis(db, 1, new Date("2026-12-09T15:02:00Z"), { marktrelevant: true, grund: "Zölle" }, { art: "drohung" }, "sonnet", 100);
  const ids = await insertSignals(db, 1, "drohung", ["Zölle"], new Date("2026-12-08T15:03:00Z"), [
    { symbol: "X", name: "US Steel", richtung: "steigt", horizont: "1_tag", konfidenz: 0.7, score: 65, preis_beim_post: 10,
      preis_beim_signal: 10, bewegung_seit_post: 0, eingepreist: false, vorlauf_24h: 3.2, warnung_eingepreist: true },
    { symbol: "AA", name: "Alcoa", richtung: "steigt", horizont: "1_tag", konfidenz: 0.6, score: 62, preis_beim_post: 20,
      preis_beim_signal: 20, bewegung_seit_post: 0, eingepreist: false, vorlauf_24h: -0.5, warnung_eingepreist: false },
    { symbol: "EWC", name: "Kanada", richtung: "faellt", horizont: "1_tag", konfidenz: 0.4, score: 40, preis_beim_post: 30,
      preis_beim_signal: 30, bewegung_seit_post: 0, eingepreist: false },
    { symbol: "NUE", name: "Nucor", richtung: "steigt", horizont: "1_tag", konfidenz: 0.45, score: 50, preis_beim_post: 50,
      preis_beim_signal: 50, bewegung_seit_post: 0, eingepreist: false },
  ]);
  await markSent(db, [ids[0], ids[1]]);
  const chk = (i: number, h: number, r: number) =>
    insertCheck(db, { id: ids[i], symbol: "", richtung: "steigt", preis_beim_signal: 10, created_at: "2026-12-07T22:04:00Z", stunden: h }, NOW, 10, r);
  await chk(0, 1, 0.4); await chk(0, 24, -2.1); await chk(1, 24, 1.5); await chk(2, 24, 0.3);
  // Papier-Depot: X offen (letzter Kurs 10,5), AA am Stop verkauft
  await oeffnePosition(db, ids[0], neuePosition("X", 10, new Date("2026-12-09T15:03:00Z"), "1_tag", 4, 2));
  await oeffnePosition(db, ids[1], neuePosition("AA", 20, new Date("2026-12-08T15:03:00Z"), "1_tag", 4, 2));
  await oeffnePosition(db, ids[3], neuePosition("NUE", 50, new Date("2026-12-08T15:03:00Z"), "1_tag", 4, 2)); // nur Schatten-Depot
  await aktualisierePosition(db, 1, NOW, { status: "offen", letzter: 10.5,
    einstieg: { preis: 10, zeit: "2026-12-09T15:05:00Z", stop: 9.6, ziel: 10.8, bis: "2026-12-10T15:05:00Z" } });
  await aktualisierePosition(db, 3, NOW, { status: "geschlossen", grund: "ziel", ausstieg: 54.5, zeitpunkt: "2026-12-08T20:00:00Z",
    rendite: 9, ergebnisEur: 79 });
  await aktualisierePosition(db, 2, NOW, { status: "geschlossen", grund: "stop", ausstieg: 19.2, zeitpunkt: "2026-12-08T18:00:00Z",
    rendite: -4, ergebnisEur: -51 });
  await setState(db, "letzter_lauf", "2026-12-09T17:58:00Z");
  await setState(db, "ok_truthsocial", "2026-12-09T17:58:00Z");
  await setState(db, "ok_whitehouse", "2026-12-09T10:00:00Z"); // 8 Std. alt -> gestoert
  await db.prepare("INSERT INTO api_costs(created_at,day,model,purpose,cost_eur) VALUES(?,?,?,?,?),(?,?,?,?,?),(?,?,?,?,?)")
    .bind("2026-12-09T15:00:00Z", "2026-12-09", "m", "a", 0.03, "2026-12-02T15:00:00Z", "2026-12-02", "m", "a", 1.2,
      "2026-11-30T15:00:00Z", "2026-11-30", "m", "a", 9).run();
  return db;
}

describe("Dashboard", () => {
  it("laedt die Zahlen aus der Datenbank", async () => {
    const d = await ladeDashboard(await befuellt(), NOW, { beobachten: true, tageslimit: 0.15, monatBudget: 5 });
    expect(d.monatKosten).toBeCloseTo(1.23); // November zaehlt nicht
    expect(d.heute.kosten).toBeCloseTo(0.03);
    expect(d.papier[0].werte[1]).toEqual({ n: 2, treffer: 1, schnitt: expect.closeTo(-0.3, 5) }); // gemeldet, nach 1 Tag
    expect(d.papier[1].werte[1].n).toBe(3); // alle Werte
    expect(d.papier[2].werte[1]).toMatchObject({ n: 1, treffer: 0 }); // mit Warnung
    expect(d.papier[3].werte[1]).toMatchObject({ n: 1, treffer: 1 }); // ohne Warnung
    expect(d.beobachtungen.map((b) => b.symbol)).toEqual(["AA", "X"]);
    expect(d.beobachtungen[1]).toMatchObject({ r1: 0.4, r24: -2.1, r120: null, warnung_eingepreist: 1 });
    expect(d.posts.map((p) => p.text)).toEqual(["Football tonight", "Huge <b>tariffs</b> on steel & aluminum!"]); // ohne "uebersprungen"
    expect(d.posts[0].grund).toBe("Sport, kein Marktbezug");
    expect(d.beobachtungen7).toBe(2);
    expect(d.depot).toMatchObject({ offen: 1, geschlossen: 1, summeEur: -51, stops: 1, ziele: 0 });
    expect(d.depot.offenEur).toBeCloseTo(1000 * (5 - 0.1) / 100 - 10); // +39 EUR nach Spread und Gebuehren
    expect(d.depotAlle).toMatchObject({ offen: 1, geschlossen: 2, summeEur: 28, stops: 1, ziele: 1 });
    expect(d.positionen.map((p) => [p.symbol, p.status, p.gesendet])).toEqual([["X", "offen", 1], ["NUE", "geschlossen", 0], ["AA", "geschlossen", 1]]);
  });

  it("zeigt die Seite sicher und verstaendlich an", async () => {
    const html = renderDashboard(await ladeDashboard(await befuellt(), NOW, { beobachten: true, tageslimit: 0.15, monatBudget: 5 }), NOW);
    expect(html).toContain("<!DOCTYPE html>");
    expect(html).toContain("1 von 2"); // Papier-Bilanz nach 1 Tag
    expect(html).toContain("Huge &lt;b&gt;tariffs&lt;/b&gt; on steel &amp; aluminum!");
    expect(html).not.toContain("<b>tariffs</b>");
    expect(html).toContain("nur Beobachtung, keine Kaufsignale");
    expect(html).toContain("läuft");
    expect(html).toContain("+3,2\u00a0%"); // Vorlauf
    expect(html).toContain("✗</span> −2,1\u00a0%");
    expect(html).toContain("Haiku: Sport, kein Marktbezug");
    expect(html).toContain("1,23\u00a0€");
    expect(html).toContain("gestört"); // Weisses Haus seit 8 Std. ohne Abruf
    expect(html).toContain("nicht marktrelevant");
    expect(html).not.toMatch(/<script/i);
    // Papier-Depot
    expect(html).toContain("Papier-Depot");
    expect(html).toContain("−51,00\u00a0€"); // geschlossen
    expect(html).toContain("+39,00\u00a0€"); // offen, Stand jetzt
    expect(html).toContain("−12,00\u00a0€"); // gesamt, gemeldet
    expect(html).toContain("Schatten-Depot: alle Sonnet-Werte");
    expect(html).toContain("+67,00\u00a0€"); // gesamt, alle Werte
    expect(html).toContain('<span class="chip">gemeldet</span>');
    expect(html).toContain("✗</span> Stop ausgelöst");
    expect(html).toContain("Stop −4,0 %, Ziel +8,0 %");
    expect(html).toContain("9,60 / 10,80"); // Stop / Ziel von X
    expect(html).toContain("+39,00\u00a0€ <span class=\"neben\">(+5,0\u00a0%)</span>"); // X: Stand jetzt
  });

  it("kommt ohne Daten zurecht", async () => {
    const html = renderDashboard(await ladeDashboard(makeD1(), NOW, { beobachten: true, tageslimit: 0.15, monatBudget: 5 }), NOW);
    expect(html).toContain("Noch keine Beobachtung gemeldet");
    expect(html).toContain("Noch keine Ergebnisse");
    expect(html).toContain("kein Lauf seit über 10 Min.");
    expect(html).toContain("Noch keine Position.");
  });

  it("zeigt Kaeufe, die auf die Handelszeit warten, ohne Ergebnis", async () => {
    const db = await befuellt();
    await oeffnePosition(db, 3, neuePosition("EWC", 30, new Date("2026-12-09T23:30:00Z"), "1_tag", 4, 2));
    const d = await ladeDashboard(db, NOW, { beobachten: true, tageslimit: 0.15, monatBudget: 5 });
    expect(d.depotAlle.offen).toBe(2);
    expect(d.depotAlle.offenEur).toBeCloseTo(39); // nur X zaehlt, EWC hat noch keinen Kaufkurs
    const html = renderDashboard(d, NOW);
    expect(html).toContain("Kauf beim ersten handelbaren Kurs");
    expect(html).toContain("Kurs bei Analyse 10.12. 00:30");
  });
});
