// Papier-Depot: Kauf zum ersten handelbaren Kurs, Stop, Ziel und Ende der Haltedauer auf erfundenen Kerzen.
import { describe, expect, it } from "vitest";
import { ergebnisEur, neuePosition, pruefe, type Position, type Verlauf } from "../src/depot";
import { handelbarAb } from "../src/time";

const KAUF = new Date("2026-12-07T15:00:00Z"); // Montag 16:00 Uhr Berlin, handelbar
const pos = (horizont = "1_tag", zeit = KAUF): Position => ({ id: 1, signal_id: 1, ...neuePosition("SMH", 100, zeit, horizont, 4, 2) });
/** 5-Minuten-Kerzen ab einem Zeitpunkt mit den angegebenen Schlusskursen. */
const kerzen = (ab: string, closes: number[]): Verlauf => {
  const t0 = Date.parse(ab) / 1000;
  return { t: closes.map((_, i) => t0 + i * 300), c: closes, step: 300 };
};

describe("Handelszeit", () => {
  it("nimmt Mo bis Fr 7:30 bis 23:00 Uhr Berliner Zeit, sonst den naechsten Werktag 7:30 Uhr", () => {
    const ab = (iso: string) => handelbarAb(new Date(iso)).toISOString();
    expect(ab("2026-12-07T15:00:00.000Z")).toBe("2026-12-07T15:00:00.000Z"); // Mo 16:00
    expect(ab("2026-12-07T22:04:00.000Z")).toBe("2026-12-08T06:30:00.000Z"); // Mo 23:04 -> Di 7:30
    expect(ab("2026-12-08T05:00:00.000Z")).toBe("2026-12-08T06:30:00.000Z"); // Di 6:00 -> Di 7:30
    expect(ab("2026-12-11T22:30:00.000Z")).toBe("2026-12-14T06:30:00.000Z"); // Fr 23:30 -> Mo 7:30
    expect(ab("2026-12-13T12:00:00.000Z")).toBe("2026-12-14T06:30:00.000Z"); // So -> Mo 7:30
    expect(ab("2026-07-06T04:00:00.000Z")).toBe("2026-07-06T05:30:00.000Z"); // Sommerzeit: Mo 6:00 -> 7:30 = 5:30 UTC
  });

  it("ueberspringt deutsche Boersenfeiertage", () => {
    const ab = (iso: string) => handelbarAb(new Date(iso)).toISOString();
    expect(ab("2026-12-23T22:30:00.000Z")).toBe("2026-12-28T06:30:00.000Z"); // Mi 23:30 -> Mo nach Weihnachten
    expect(ab("2026-12-24T10:00:00.000Z")).toBe("2026-12-28T06:30:00.000Z"); // Heiligabend
    expect(ab("2026-12-30T12:59:00.000Z")).toBe("2026-12-30T12:59:00.000Z"); // 30.12. bis 14 Uhr
    expect(ab("2026-12-30T13:00:00.000Z")).toBe("2027-01-04T06:30:00.000Z"); // danach erst Mo, 4.1.
    expect(ab("2027-03-26T09:00:00.000Z")).toBe("2027-03-30T05:30:00.000Z"); // Karfreitag -> Di nach Ostern (Sommerzeit)
  });
});

describe("Papier-Depot", () => {
  it("legt Stop, Ziel und Haltedauer fest", () => {
    const p = pos();
    expect(p.stop).toBeCloseTo(96);
    expect(p.ziel).toBeCloseTo(108);
    expect(p.einsatz_eur).toBe(1000);
    expect(p.bis).toBe("2026-12-08T15:00:00.000Z");
    expect(pos("stunden").bis).toBe("2026-12-07T19:00:00.000Z");
    expect(pos("wochen").bis).toBe("2026-12-12T15:00:00.000Z");
    expect(pos("unbekannt").bis).toBe("2026-12-08T15:00:00.000Z"); // sonst 1 Tag
  });

  it("rechnet Gebuehren und Spread wie im Backtest", () => {
    expect(ergebnisEur(1000, 8)).toBeCloseTo(69); // 80 - 1 Spread - 10 Gebuehren
    expect(ergebnisEur(1000, -4)).toBeCloseTo(-51);
    expect(ergebnisEur(1000, 0)).toBeCloseTo(-11);
  });

  it("kauft waehrend der Handelszeit zum Schlusskurs der laufenden Kerze", () => {
    const e = pruefe(pos(), kerzen("2026-12-07T14:55:00Z", [99, 100.4]), new Date("2026-12-07T15:02:00Z"));
    // 14:55 bis 15:00 endet genau beim Signal; die Kerze ab 15:00 laeuft noch: Kauf zu 100,40, Zeitpunkt jetzt
    expect(e).toMatchObject({ status: "offen", letzter: 100.4,
      einstieg: { preis: 100.4, zeit: "2026-12-07T15:02:00.000Z", bis: "2026-12-08T15:02:00.000Z" } });
    if (e.status === "offen") {
      expect(e.einstieg!.stop).toBeCloseTo(96.384);
      expect(e.einstieg!.ziel).toBeCloseTo(108.432);
    }
  });

  it("kauft nachts erst zum ersten Kurs ab 7:30 Uhr am naechsten Werktag", () => {
    const nachts = pos("1_tag", new Date("2026-12-07T22:04:00Z")); // Mo 23:04 Uhr, Nachbörse noch offen
    const v = kerzen("2026-12-07T22:00:00Z", [100, 100.2]); // US-Nachbörse, für dich nicht handelbar
    const morgen = kerzen("2026-12-08T09:00:00Z", [103, 104]); // Vorbörse 10:00 Uhr Berlin
    const e = pruefe(nachts, { t: [...v.t, ...morgen.t], c: [...v.c, ...morgen.c], step: 300 }, new Date("2026-12-08T09:30:00Z"));
    expect(e).toMatchObject({ status: "offen", letzter: 104,
      einstieg: { preis: 103, zeit: "2026-12-08T09:05:00.000Z", bis: "2026-12-09T09:05:00.000Z" } });
  });

  it("verkauft am Ziel", () => {
    const e = pruefe(pos(), kerzen("2026-12-07T15:00:00Z", [100, 104, 108.5, 90]), new Date("2026-12-07T16:00:00Z"));
    expect(e).toMatchObject({ status: "geschlossen", grund: "ziel", ausstieg: 108.5, zeitpunkt: "2026-12-07T15:15:00.000Z",
      einstieg: { preis: 100 } });
    if (e.status === "geschlossen") expect(e.ergebnisEur).toBeCloseTo(74);
  });

  it("verkauft am Stop", () => {
    const e = pruefe(pos(), kerzen("2026-12-07T15:00:00Z", [100, 99, 95.5, 120]), new Date("2026-12-07T16:00:00Z"));
    expect(e).toMatchObject({ status: "geschlossen", grund: "stop", ausstieg: 95.5 });
  });

  it("rechnet nach bestaetigtem Kauf nur mit Kerzen danach", () => {
    const p = { ...pos(), einstieg_bestaetigt: 1 };
    const e = pruefe(p, kerzen("2026-12-07T14:50:00Z", [50, 200, 101]), new Date("2026-12-07T15:20:00Z"));
    // 14:50 bis 14:55 ist vorbei, 14:55 bis 15:00 endet genau beim Kauf; erst 15:00 zaehlt
    expect(e).toEqual({ status: "offen", letzter: 101 });
  });

  it("verkauft nach der Haltedauer zur ersten Kerze danach", () => {
    const p = { ...pos("stunden"), einstieg_bestaetigt: 1 }; // bis 19:00
    const v = kerzen("2026-12-07T18:50:00Z", [100.2, 100.4, 101]);
    v.t = [Date.parse("2026-12-07T15:00:00Z") / 1000, ...v.t];
    v.c = [100.1, ...v.c];
    const e = pruefe(p, v, new Date("2026-12-07T19:30:00Z"));
    expect(e).toMatchObject({ status: "geschlossen", grund: "zeit", ausstieg: 100.4, zeitpunkt: "2026-12-07T19:00:00.000Z" });
  });

  it("verkauft nicht in der US-Nachboerse nach 23 Uhr, sondern am naechsten Morgen", () => {
    const p = { ...pos("wochen"), einstieg_bestaetigt: 1 };
    const nachts = kerzen("2026-12-07T22:30:00Z", [95, 109]); // Stop und Ziel nach 23:30 Uhr Berlin, nicht handelbar
    expect(pruefe(p, nachts, new Date("2026-12-07T23:30:00Z"))).toEqual({ status: "offen", letzter: 109 });
    const morgen = kerzen("2026-12-08T09:00:00Z", [95.8]);
    const e = pruefe(p, { t: [...nachts.t, ...morgen.t], c: [...nachts.c, ...morgen.c], step: 300 }, new Date("2026-12-08T09:30:00Z"));
    expect(e).toMatchObject({ status: "geschlossen", grund: "stop", ausstieg: 95.8, zeitpunkt: "2026-12-08T09:05:00.000Z" });
  });

  it("verkauft nach Ablauf an Heiligabend erst am naechsten deutschen Handelstag", () => {
    const p = { ...pos("mehrere_tage", new Date("2026-12-21T21:50:00Z")), einstieg_bestaetigt: 1 }; // bis 24.12., 22:50 Uhr
    const heilig = kerzen("2026-12-24T21:45:00Z", [103, 103]);
    const montag = kerzen("2026-12-28T09:00:00Z", [105]);
    const e = pruefe(p, { t: [...heilig.t, ...montag.t], c: [...heilig.c, ...montag.c], step: 300 }, new Date("2026-12-28T10:00:00Z"));
    expect(e).toMatchObject({ status: "geschlossen", grund: "zeit", ausstieg: 105, zeitpunkt: "2026-12-28T09:05:00.000Z" });
  });

  it("bleibt offen, wenn die Boerse nach Ablauf noch zu ist", () => {
    const p = { ...pos("stunden"), einstieg_bestaetigt: 1 };
    const e = pruefe(p, kerzen("2026-12-07T18:00:00Z", [100.5, 100.7]), new Date("2026-12-08T02:00:00Z"));
    expect(e).toEqual({ status: "offen", letzter: 100.7 });
  });

  it("wartet mit dem Kauf ueber Weihnachten und sortiert den Wert nicht zu frueh aus", () => {
    const p = pos("stunden", new Date("2026-12-23T22:30:00Z")); // Mi 23:30 Uhr
    const heilig = kerzen("2026-12-24T15:00:00Z", [103, 103]); // US-Boerse offen, deutsche Handelsplaetze zu
    expect(pruefe(p, heilig, new Date("2026-12-28T08:00:00Z"))).toEqual({ status: "offen", letzter: null });
    const montag = kerzen("2026-12-28T09:00:00Z", [104]);
    const e = pruefe(p, { t: [...heilig.t, ...montag.t], c: [...heilig.c, ...montag.c], step: 300 }, new Date("2026-12-28T09:10:00Z"));
    expect(e).toMatchObject({ status: "offen", einstieg: { preis: 104, zeit: "2026-12-28T09:05:00.000Z" } });
  });

  it("bleibt ohne Kurse offen und sortiert erst 3 Tage nach Ablauf aus", () => {
    expect(pruefe(pos(), { t: [], c: [], step: 300 }, new Date("2026-12-07T16:00:00Z"))).toEqual({ status: "offen", letzter: null });
    expect(pruefe(pos(), null, new Date("2026-12-11T14:00:00Z"))).toEqual({ status: "offen", letzter: null });
    expect(pruefe(pos(), null, new Date("2026-12-11T16:00:00Z"))).toEqual({ status: "ohne_kurse" });
  });
});
