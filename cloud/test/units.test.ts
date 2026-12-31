import { describe, expect, it } from "vitest";
import { Claude, istBildFehler, itemBlock, validateAnalyse } from "../src/claude";
import { kostenEur } from "../src/costs";
import { ersterKursAb, ohneHandelSeit, parseChart, parseVorlauf } from "../src/market";
import { istKandidat, quellenFuerMinute } from "../src/pipeline";
import { eingepreist, renditeInRichtung, score, vorschlag } from "../src/score";
import { brauchtBildkopie, erlassText, ERLASS_MAX, parseFederalRegister, parseTruthFeed, parseWhiteHouseFeed, stripHtml } from "../src/sources";
import { deNum, dePct, formatSignal, warntEingepreist } from "../src/telegram";
import { kuerze, nurMedien, sauber } from "../src/text";
import { berlin, berlinOffset, deStatus, newYorkOffset, usStatus, usFeiertag } from "../src/time";
import { readFixture } from "./d1shim";

describe("Quellen", () => {
  it("liest den Truth-Social-Feed", () => {
    const items = parseTruthFeed(readFixture("truth_feed.xml"));
    expect(items.map((i) => i.externalId)).toEqual(["1001", "1002", "1003", "1004"]); // 1005 geloescht
    expect(items[0].url).toBe("https://truthsocial.com/@realDonaldTrump/1001");
    expect(items[0].publishedAt).toBe("2026-12-07T14:00:00.000Z");
    expect(items[2].imageUrls.length).toBe(1);
    expect(items[3].kind).toBe("repost");
    expect(items.every((i) => i.text.length > 0 && !i.text.includes("<p>"))).toBe(true);
  });

  it("liest Weisses Haus und Federal Register", () => {
    const wh = parseWhiteHouseFeed(readFixture("whitehouse_feed.xml"));
    expect(wh.length).toBe(1);
    expect(wh[0].kind).toBe("presidential_action");
    const fr = parseFederalRegister(JSON.parse(readFixture("federal_register.json")));
    expect(fr[0].externalId).toBe("2026-99999");
    expect(fr[0].text).toContain("EO 14999");
    expect(fr[0].publishedAt).toBe("2026-12-01T00:00:00.000Z");
  });

  it("liest den vollen Text eines Erlasses statt nur den Anriss", () => {
    const menue = '<div class="topper"><svg></svg><ul><li><a href="/x">Executive Orders</a></li></ul>\n\n   <h1>Presidential Actions</h1></div>';
    const feed = (erwaegungen: string) => `<rss><channel><item><title>ADJUSTING IMPORTS OF COPPER</title><link>https://wh.test/kupfer</link>
      <pubDate>Thu, 31 Dec 2026 02:39:01 +0000</pubDate><category>Proclamations</category><guid>g1</guid>
      <description><![CDATA[<p>BY THE PRESIDENT OF THE UNITED STATES OF AMERICA A PROCLAMATION 1.  In Proclamation 10962 I found [&#8230;]</p>
<p>The post <a href="u">ADJUSTING IMPORTS OF COPPER</a> appeared first on <a href="w">The White House</a>.</p>]]></description>
      <content:encoded><![CDATA[${menue}<p class="c">BY THE PRESIDENT OF THE UNITED STATES OF AMERICA</p>

<p>A PROCLAMATION</p><p>1.&nbsp; In Proclamation 10962 I found this (threat).${erwaegungen}</p>
<p>NOW, THEREFORE, I, DONALD J. TRUMP, proclaim: a 15 percent tariff from January 1, 2027.</p>
<p>The post <a href="u">ADJUSTING IMPORTS OF COPPER</a> appeared first on <a href="w">The White House</a>.</p>]]></content:encoded></item></channel></rss>`;
    const kurz = parseWhiteHouseFeed(feed(""))[0];
    expect(kurz.text).toBe("ADJUSTING IMPORTS OF COPPER\n[Proclamations]\nBY THE PRESIDENT OF THE UNITED STATES OF AMERICA\nA PROCLAMATION\n"
      + "1. In Proclamation 10962 I found this (threat).\nNOW, THEREFORE, I, DONALD J. TRUMP, proclaim: a 15 percent tariff from January 1, 2027.");
    // sehr lang: Anfang und Anordnung bleiben, die Erwaegungsgruende dazwischen fallen weg
    const lang = parseWhiteHouseFeed(feed(" whereas".repeat(5000)))[0];
    expect(lang.text.length).toBeLessThan(ERLASS_MAX + 200);
    expect(lang.text).toContain("[...]\nNOW, THEREFORE");
    expect(itemBlock(lang)).toContain("15 percent tariff from January 1, 2027.");
    // ohne vollen Text oder bei unbekanntem Aufbau bleibt es beim Anriss
    const ohne = parseWhiteHouseFeed(feed("").replace(/<content:encoded>[\s\S]*<\/content:encoded>/, ""))[0];
    expect(ohne.text).toContain("I found […]");
    expect(ohne.text).not.toContain("NOW, THEREFORE");
    expect(erlassText("<p>Ganz anderer Inhalt</p>", "BY THE PRESIDENT OF THE UNITED STATES")).toBeNull();
    expect(erlassText("", "")).toBeNull();
  });

  it("entfernt HTML und Entities", () => {
    expect(stripHtml("<p>A &amp; B</p><p>&#8220;C&#8221;</p>")).toBe("A & B\n“C”");
  });
});

describe("Zeit und Handelszeiten", () => {
  it("kennt die Sommerzeit", () => {
    expect(berlinOffset(new Date("2026-03-29T00:59:00Z"))).toBe(1);
    expect(berlinOffset(new Date("2026-03-29T01:00:00Z"))).toBe(2);
    expect(berlinOffset(new Date("2026-10-25T00:59:00Z"))).toBe(2);
    expect(berlinOffset(new Date("2026-10-25T01:00:00Z"))).toBe(1);
    expect(newYorkOffset(new Date("2026-03-08T06:59:00Z"))).toBe(-5);
    expect(newYorkOffset(new Date("2026-03-08T07:00:00Z"))).toBe(-4);
    expect(newYorkOffset(new Date("2026-11-01T05:59:00Z"))).toBe(-4);
    expect(newYorkOffset(new Date("2026-11-01T06:00:00Z"))).toBe(-5);
  });

  it("zeigt Boersenstatus", () => {
    expect(usStatus(new Date("2026-12-08T15:00:00Z"))).toBe("US-Börse: offen");
    expect(usStatus(new Date("2026-12-08T12:00:00Z"))).toBe("US-Börse: vorbörslich");
    expect(usStatus(new Date("2026-12-12T15:00:00Z"))).toBe("US-Börse: Wochenende");
    expect(deStatus(new Date("2026-12-08T21:30:00Z"))).toBe("LS Exchange: offen (breitere Spreads)");
    expect(deStatus(new Date("2026-12-08T10:00:00Z"))).toBe("Tradegate/LS: offen");
    expect(berlin(new Date("2026-12-08T07:39:00Z")).hhmm).toBe("08:39");
  });

  it("kennt Boersenfeiertage", () => {
    expect(deStatus(new Date("2026-12-24T10:00:00Z"))).toBe("Tradegate/LS: Feiertag");
    expect(usStatus(new Date("2026-12-24T15:00:00Z"))).toBe("US-Börse: offen");
    expect(usStatus(new Date("2026-12-25T15:00:00Z"))).toBe("US-Börse: Feiertag");
    expect(deStatus(new Date("2026-12-30T14:00:00Z"))).toBe("Tradegate/LS: geschlossen");
    const us = (von: string, tage: number) => Array.from({ length: tage }, (_, i) => new Date(Date.parse(von) + i * 86400_000).toISOString().slice(0, 10))
      .filter((d) => usFeiertag(d) && ![0, 6].includes(new Date(d).getUTCDay()));
    // Amtliche NYSE-Liste 2026 und 2027
    expect(us("2026-01-01", 365)).toEqual(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25"]);
    expect(us("2027-01-01", 365)).toEqual(["2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]);
  });

  it("verteilt die Quellen auf die Minuten", () => {
    expect(quellenFuerMinute(2)).toEqual(["truthsocial"]);
    expect(quellenFuerMinute(30)).toEqual(["truthsocial", "whitehouse"]);
    expect(quellenFuerMinute(14)).toEqual(["truthsocial", "federal_register"]);
  });
});

describe("Score", () => {
  it("rechnet wie die PC-Version", () => {
    expect(score(0.8, "drohung", true, false, null)).toBe(60);
    expect(score(0.75, "umgesetzte_massnahme", true, false, null)).toBe(75);
    expect(score(0.6, "meinung", true, false, null)).toBe(30);
    expect(score(0.8, "drohung", false, true, null)).toBe(15);
    expect(score(1, "umgesetzte_massnahme", true, false, 0.7)).toBe(100);
    expect(eingepreist("steigt", 2.5, 2)).toBe(true);
    expect(eingepreist("faellt", 2.5, 2)).toBe(false);
    expect(eingepreist("faellt", null, 2)).toBe(false);
    const v = vorschlag(100, "steigt", 4, 2);
    expect([v.stop, v.ziel].map((x) => Math.round(x * 100) / 100)).toEqual([96, 108]);
    expect(renditeInRichtung(100, 98, "faellt")).toBeCloseTo(2);
  });

  it("rechnet Kosten in Euro", () => {
    const u = { model: "claude-sonnet-5-5-20261101", input: 1000, output: 200, cache_read: 0, cache_write: 0 };
    expect(kostenEur(u, 0.86)).toBeCloseTo(0.00344, 6);
    expect(kostenEur({ ...u, model: "unbekannt" }, 1)).toBeCloseTo(0.01, 6); // vorsichtig teuer
  });
});

describe("Bilder, die Claude nicht laden kann", () => {
  it("wartet nur bei wenig Text und noch ohne Archivkopie", () => {
    const ts = "https://static-assets-1.truthsocial.com/x/a.jpg";
    const archiv = "https://truth-archive.us-iad-1.linodeobjects.com/attachments/1/a.jpg";
    const RT = "RT: https://truthsocial.com/users/realDonaldTrump/statuses/1\nView image\nQuoted Donald J. Trump\n\nView video";
    expect(brauchtBildkopie({ text: "View image", imageUrls: [ts] })).toBe(true);
    expect(brauchtBildkopie({ text: `${"x".repeat(250)}\n${RT}`, imageUrls: [ts] })).toBe(true);
    expect(brauchtBildkopie({ text: "View image\nView image", imageUrls: [archiv, ts] })).toBe(true);
    expect(brauchtBildkopie({ text: "View image", imageUrls: [archiv] })).toBe(false);
    expect(brauchtBildkopie({ text: "View video", imageUrls: [] })).toBe(false);
    expect(brauchtBildkopie({ text: "x".repeat(280), imageUrls: [ts] })).toBe(false); // langer Text: sofort pruefen
    expect(brauchtBildkopie({ text: "View image", imageUrls: ["https://nottruthsocial.com/a.jpg"] })).toBe(false);
  });

  it("wiederholt ohne Bilder", async () => {
    const calls: any[] = [];
    const client: any = { messages: { create: async (p: any) => {
      calls.push(p);
      if (p.messages[0].content.some((b: any) => b.type === "image")) {
        throw Object.assign(new Error("400 Unable to download the file. Please verify the URL and try again."), { status: 400 });
      }
      return { content: [{ type: "text", text: JSON.stringify({ marktrelevant: false, grund: "g", themen: [], art: "meinung", neu: true,
        instrumente: [], hauptrisiko: "", begruendung: "" }) }], stop_reason: "end_turn", model: p.model, usage: {} };
    } } };
    const c = new Claude(client, "claude-haiku-5-5", "claude-sonnet-5-5", "medium");
    const item = { source: "truthsocial" as const, externalId: "9", publishedAt: "2026-12-08T11:35:40.000Z", text: "View image",
      url: "u", kind: "quote" as const, imageUrls: ["https://static-assets-1.truthsocial.com/x.jpg"] };
    expect((await c.vorpruefung(item, "k")).result?.marktrelevant).toBe(false);
    expect(calls.length).toBe(2);
    expect(calls[1].messages[0].content.at(-1).text).toContain("nicht geladen werden");
    await c.vorpruefung(item, "k"); // beim naechsten Mal gleich ohne Bilder
    expect(calls.length).toBe(3);
  });

  it("andere Fehler werden nicht verschluckt", () => {
    expect(istBildFehler({ status: 400, message: "400 Unable to download the file." })).toBe(true);
    expect(istBildFehler({ status: 529, message: "Overloaded" })).toBe(false);
    expect(istBildFehler({ status: 400, message: "max_tokens too large" })).toBe(false);
  });
});

describe("Sonnet nur fuer Kandidaten", () => {
  const v = (art: string, neu: boolean, konf: number[]) => ({ marktrelevant: true, grund: "", themen: [], art, neu,
    hauptrisiko: "", begruendung: "", instrumente: konf.map((k) => ({ konfidenz: k })) }) as any;
  it("entscheidet nach Haikus moeglichem Score", () => {
    expect(istKandidat(v("drohung", true, [0.4, 0.6]), 40)).toBe(true);   // 0,75 x 0,6 = 45
    expect(istKandidat(v("drohung", true, [0.5]), 40)).toBe(false);       // 37,5
    expect(istKandidat(v("meinung", true, [0.6]), 40)).toBe(false);       // 30
    expect(istKandidat(v("umgesetzte_massnahme", false, [0.8]), 40)).toBe(true); // Wiederholung: 40
    expect(istKandidat(v("ankuendigung_mit_termin", true, []), 40)).toBe(true);  // offizielle Massnahme ohne Werte
    expect(istKandidat(v("meinung", true, []), 40)).toBe(false);
  });
});

describe("Kurse", () => {
  it("nimmt den letzten fertigen Kurs vor dem Post", () => {
    const data = { chart: { result: [{ meta: { regularMarketPrice: 9 }, timestamp: [1000, 1300, 1600, 1900],
      indicators: { quote: [{ close: [10, 11, null, 13] }] } }] } };
    expect(parseChart(data, 1650, 300)).toEqual({ ref: 11, now: 13 });
    expect(parseChart(data, 500, 300)).toEqual({ ref: 10, now: 13 });
    expect(parseChart(null, 500, 300)).toEqual({ ref: null, now: null });
  });

  it("erkennt, wenn seit dem Post noch nicht gehandelt wurde", () => {
    const data = { chart: { result: [{ timestamp: [1000, 1300, 1600], indicators: { quote: [{ close: [10, 11, null] }] } }] } };
    expect(ohneHandelSeit(data, 1600, 300)).toEqual(new Date(1_600_000)); // letzter Kurs endet vor dem Post
    expect(ohneHandelSeit(data, 1500, 300)).toBeNull(); // Kerze lief beim Post noch
    expect(ohneHandelSeit(null, 1500, 300)).toBeNull();
  });

  it("nimmt fuer die Nachbewertung den ersten Kurs ab der Faelligkeit", () => {
    const v = { t: [0, 300, 90_000], c: [100, 101, 105], step: 300 };
    const s = (x: number) => new Date(x * 1000);
    expect(ersterKursAb(v, s(600), s(700))).toBe(101); // Kerze endet genau zur Faelligkeit
    expect(ersterKursAb(v, s(601), s(700))).toBeNull(); // Boerse zu: noch kein Kurs
    expect(ersterKursAb(v, s(601), s(95_000))).toBe(105); // erster Kurs danach
    expect(ersterKursAb(null, s(0), s(1))).toBeNull();
  });

  it("misst den Kurslauf der 24 Std. vor dem Post", () => {
    const h = 3600;
    const data = { chart: { result: [{ timestamp: [0, 12 * h, 24 * h, 30 * h, 36 * h],
      indicators: { quote: [{ close: [100, 102, 103, 104, 110] }] } }] } };
    // Post bei 31 Std.: letzte fertige Kerze 30 Std. (104), 24 Std. davor (6 Std.) gilt der Kurs von 0 Std. (100)
    expect(parseVorlauf(data, 31 * h, 300)).toBeCloseTo(4);
    expect(parseVorlauf(data, 13 * h, 300)).toBeNull(); // keine Daten 24 Std. vorher
    expect(parseVorlauf(null, 13 * h, 300)).toBeNull();
  });
});

describe("Info-Meldung", () => {
  const item = { source: "truthsocial", externalId: "9", publishedAt: "2026-12-11T17:04:58Z", text: "Holiday ceasefire agreed with Putin.",
    url: "https://x.test/9", kind: "post", imageUrls: [] } as any;
  const a = { themen: ["Ukraine-Krieg"], art: "meinung", neu: false, hauptrisiko: "Feuerpausen waren oft kurzlebig und sind vermutlich schon eingepreist.",
    begruendung: "Befristete Feuerpause, keine verbindliche Maßnahme.", instrumente: [] } as any;
  const z = { symbol: "RHM.DE", name: "Rheinmetall", richtung: "faellt", horizont: "1_tag", konfidenz: 0.55, score: 14, preis: 1650.5,
    move: -1.2, eingepreist: false, in_de_handelbar: true, alternative: "", vorschlag: { einstieg: 1650.5, stop: 1716.52, ziel: 1518.46 }, vorlauf: 0.8 };
  it("zeigt Haikus Einschaetzung mit Kursen, ohne Kaufvorschlag", () => {
    const m = formatSignal(item, a, [z], "Xetra geschlossen", "info_haiku");
    expect(m).toContain("📰 <b>Info</b> · marktrelevant · Score bis 14/100 · kein Signal");
    expect(m).toContain("📉 <b>RHM.DE</b> (Rheinmetall) fällt · 1 Tag · Konfidenz 0,55 · Score 14");
    expect(m).toContain("Kurs 1.650,50 · seit Post −1,2 % · 24 Std. davor +0,8 %");
    expect(m).toContain("🔎 Notiz: Haiku hält es selbst für vermutlich schon eingepreist.");
    expect(m).toContain("💬 Befristete Feuerpause");
    expect(m).toContain("schnelle Einschätzung von Haiku");
    expect(m).not.toContain("Vorschlag:");
    expect(m).not.toContain("Backtest");
  });
  it("zeigt Bild-Posts lesbar statt als View image", () => {
    const m = formatSignal({ ...item, text: "View image" }, a, [z], "Xetra geschlossen", "info_haiku");
    expect(m).toContain('Uhr:</i> Bild ohne Text, Inhalt siehe 💬 <a href="https://x.test/9">Link</a>');
    expect(nurMedien("View image\nView image")).toBe("Bilder ohne Text");
    expect(nurMedien("View video")).toBe("Video ohne Text");
    expect(nurMedien("Great day! View image")).toBeNull();
    expect(nurMedien("")).toBeNull();
  });
  it("zeigt bei geschlossener Boerse den Stand des Kurses statt 0 %", () => {
    const m = formatSignal(item, a, [{ ...z, move: 0, ohneHandelSeit: new Date("2026-12-24T17:00:00Z") }], "X", true);
    expect(m).toContain("Kurs 1.650,50 (Stand 24.12. 18:00 Uhr) · ⏳ seit dem Post noch kein neuer Kurs, beim Broker prüfen · 24 Std. davor +0,8 %");
    expect(m).not.toContain("seit Post");
  });
  it("kennzeichnet Sonnet-Werte unter der Schwelle", () => {
    const m = formatSignal(item, a, [z], "Xetra geschlossen", "info_sonnet");
    expect(m).toContain("📰 <b>Info</b> · von Sonnet geprüft · Score 14/100, unter der Meldeschwelle");
    expect(m).toContain("🔎 Notiz: Sonnet hält es selbst für vermutlich schon eingepreist.");
    expect(m).not.toContain("Vorschlag:");
  });
});

describe("Telegram-Text", () => {
  it("formatiert deutsche Zahlen", () => {
    expect(deNum(1234.5)).toBe("1.234,50");
    expect(deNum(-0.5, 1)).toBe("-0,5");
    expect(deNum(60, 0)).toBe("60");
    expect(dePct(-1.04)).toBe("−1,0 %");
  });

  it("baut die Signal-Nachricht und maskiert HTML", () => {
    const item = { source: "truthsocial" as const, externalId: "1", publishedAt: "2026-12-07T18:30:00.000Z",
      text: "Tariffs <big> & bold", url: "https://x.test/1", kind: "post" as const, imageUrls: [] };
    const a = { themen: ["Zölle"], art: "drohung" as const, neu: true, instrumente: [], hauptrisiko: "TACO", begruendung: "Weil." };
    const text = formatSignal(item, a, [{ symbol: "NVDA", name: "NVIDIA", richtung: "faellt", horizont: "1_tag", konfidenz: 0.8,
      score: 60, preis: 99, move: -1, eingepreist: false, in_de_handelbar: true, alternative: "", vorschlag: null }], "X");
    expect(text).toContain("07.12. 19:30 Uhr");
    expect(text).toContain("Tariffs &lt;big&gt; &amp; bold");
    expect(text).toContain("Score 60/100");
    expect(text).toContain("Hauptrisiko");
  });

  it("zeigt im Beobachten-Modus keinen Kaufvorschlag", () => {
    const item = { source: "truthsocial" as const, externalId: "1", publishedAt: "2026-12-07T18:30:00.000Z",
      text: "Big deal", url: "https://x.test/1", kind: "post" as const, imageUrls: [] };
    const a = { themen: ["Handel"], art: "umgesetzte_massnahme" as const, neu: true, instrumente: [], hauptrisiko: "R", begruendung: "B" };
    const z = { symbol: "AAPL", name: "Apple", richtung: "steigt", horizont: "1_tag", konfidenz: 0.8, score: 65, preis: 100, move: 0.5,
      eingepreist: false, in_de_handelbar: true, alternative: "", vorschlag: { einstieg: 100, stop: 96, ziel: 108 } };
    const normal = formatSignal(item, a, [z], "X");
    expect(normal).toContain("Vorschlag: Einstieg");
    const beob = formatSignal(item, a, [z], "X", true);
    expect(beob).toContain("Beobachtung");
    expect(beob).toContain("kein Kaufsignal");
    expect(beob).not.toContain("Vorschlag");
    expect(beob).toContain("Papier-Trade");
  });

  it("zeigt Vorlauf und Sonnets Eingepreist-Warnung als Notiz", () => {
    const item = { source: "truthsocial" as const, externalId: "1", publishedAt: "2026-12-07T18:30:00.000Z",
      text: "Strike", url: "https://x.test/1", kind: "post" as const, imageUrls: [] };
    const a = { themen: ["Iran"], art: "umgesetzte_massnahme" as const, neu: true, instrumente: [],
      hauptrisiko: "Der Anstieg ist womöglich schon eingepreist.", begruendung: "B" };
    const z = { symbol: "BZ=F", name: "Brent", richtung: "steigt", horizont: "1_tag", konfidenz: 0.7, score: 62, preis: 80, move: 0.2,
      eingepreist: false, in_de_handelbar: true, alternative: "", vorschlag: null, vorlauf: 4.5 };
    const t = formatSignal(item, a, [z], "X", true);
    expect(t).toContain("24 Std. davor +4,5 %");
    expect(t).toContain("Notiz: Sonnet hält es selbst für vermutlich schon eingepreist");
    const ohne = formatSignal(item, { ...a, hauptrisiko: "Deal platzt" }, [{ ...z, vorlauf: null }], "X", true);
    expect(ohne).not.toContain("24 Std. davor");
    expect(ohne).not.toContain("Notiz:");
  });

  it("erkennt die Eingepreist-Warnung in verschiedenen Formulierungen", () => {
    expect(warntEingepreist("Teilweise bereits eingepreist")).toBe(true);
    expect(warntEingepreist("Markt hat das schon erwartet")).toBe(true);
    expect(warntEingepreist("could be priced in already")).toBe(true);
    expect(warntEingepreist("Gegenreaktion der EU")).toBe(false);
  });
});

describe("Claude-Aufrufe", () => {
  it("prueft und begrenzt die Analyse", () => {
    const ins = { name: "A", yahoo_symbol: " A ", typ: "aktie", richtung: "steigt", horizont: "1_tag", konfidenz: 3,
      in_de_handelbar: true, handelbare_alternative: "" };
    const a = validateAnalyse({ themen: ["x"], art: "drohung", neu: true, instrumente: Array(8).fill(ins), hauptrisiko: "", begruendung: "" });
    expect(a.instrumente.length).toBe(6);
    expect(a.instrumente[0]).toMatchObject({ yahoo_symbol: "A", konfidenz: 1 });
    expect(() => validateAnalyse({ art: "quatsch", instrumente: [] })).toThrow();
  });

  it("schickt die richtigen Parameter", async () => {
    const calls: any[] = [];
    const answer = (obj: unknown, model: string) => ({ content: [{ type: "text", text: JSON.stringify(obj) }], stop_reason: "end_turn",
      model, usage: { input_tokens: 10, output_tokens: 5 } });
    const client: any = {
      messages: { create: async (p: any) => (calls.push(p), answer({ marktrelevant: true, grund: "g", themen: [], art: "drohung",
        neu: true, instrumente: [], hauptrisiko: "", begruendung: "" }, p.model)) },
      beta: { messages: { create: async (p: any) => (calls.push(p), answer({ themen: [], art: "meinung", neu: true, instrumente: [],
        hauptrisiko: "", begruendung: "" }, p.model)) } },
    };
    const c = new Claude(client, "claude-haiku-5-5", "claude-sonnet-5-5", "medium");
    const item = { source: "truthsocial" as const, externalId: "1", publishedAt: "2026-12-07T18:30:00.000Z", text: "t",
      url: "u", kind: "post" as const, imageUrls: ["https://img.test/a.jpg", "b", "c"] };
    const vp = await c.vorpruefung(item, "kontext");
    expect(vp.result).toMatchObject({ marktrelevant: true, art: "drohung" });
    const r = await c.analyse(item, "kontext");
    expect(r.usage).toMatchObject({ model: "claude-sonnet-5-5", input: 10, output: 5 });
    expect(calls[0]).toMatchObject({ model: "claude-haiku-5-5", thinking: { type: "disabled" } });
    expect(calls[0].output_config.format.schema.required).toContain("marktrelevant");
    expect(calls[0].output_config.format.schema.required).toContain("instrumente");
    expect(calls[0].fallbacks).toBeUndefined(); // Haiku kennt kein Ausweichmodell
    expect(calls[0].messages[0].content.at(-1).text).toContain("kontext");
    expect(calls[1]).toMatchObject({ fallbacks: "default", betas: ["server-side-fallback-2026-07-01"] });
    expect(calls[1].output_config.effort).toBe("medium");
    expect(calls[1].system[0].cache_control).toEqual({ type: "ephemeral" });
    expect(calls[1].messages[0].content.filter((b: any) => b.type === "image").length).toBe(2);
  });
});

describe("Text kuerzen", () => {
  const halbe = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;
  it("laesst kein halbes Emoji uebrig", () => {
    const k = kuerze("ab😀cd", 3); // 3 Einheiten waeren "ab" + halbes Emoji
    expect(k).toBe("ab");
    expect(halbe.test(k)).toBe(false);
  });
  it("behaelt ganze Emojis und kurze Texte", () => {
    expect(kuerze("ab😀cd", 4)).toBe("ab😀");
    expect(kuerze("kurz", 220)).toBe("kurz");
  });
  it("entfernt kaputte Haelften aus Quelltexten", () => {
    expect(sauber("a\uD83Db\uDE00c")).toBe("abc");
    expect(sauber("ok 😀")).toBe("ok 😀");
  });
  it("ergibt gueltiges JSON fuer die Claude-API", () => {
    const k = kuerze("x".repeat(5999) + "😀", 6000);
    expect(JSON.stringify(k)).not.toMatch(/\\ud83d/i);
  });
});
