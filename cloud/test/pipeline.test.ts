// Ende-zu-Ende mit erfundenen Posts, Schein-Claude, Schein-Kursen und echter SQL-Datenbank (kein Netz, keine Kosten).
import { describe, expect, it } from "vitest";
import type { Analyse, Usage } from "../src/claude";
import type { Verlauf } from "../src/depot";
import type { Quote } from "../src/market";
import { Lauf, type Cfg, type Deps } from "../src/pipeline";
import { parseTruthFeed, type Item } from "../src/sources";
import { makeD1, readFixture } from "./d1shim";

const INS = (o: object) => ({ typ: "aktie", horizont: "1_tag", in_de_handelbar: true, handelbare_alternative: "", ...o });
const ANALYSEN: Record<string, Analyse> = {
  "1001": { themen: ["Zoelle", "Chips"], art: "drohung", neu: true, hauptrisiko: "Drohungen werden oft zurueckgenommen.", begruendung: "Test.",
    instrumente: [INS({ name: "NVIDIA", yahoo_symbol: "NVDA", richtung: "faellt", konfidenz: 0.8 }) as any] },
  "1002": { themen: ["Zoelle", "Chips"], art: "umgesetzte_massnahme", neu: true, hauptrisiko: "Schon eingepreist.", begruendung: "Test.",
    instrumente: [INS({ name: "Halbleiter-ETF", yahoo_symbol: "SMH", typ: "etf", richtung: "steigt", konfidenz: 0.75,
      in_de_handelbar: false, handelbare_alternative: "VanEck Semiconductor UCITS ETF (VVSM.DE)" }) as any] },
  "1003": { themen: ["Firma Y"], art: "meinung", neu: true, hauptrisiko: "Lob allein bewegt selten.", begruendung: "Test.",
    instrumente: [INS({ name: "Firma Y", yahoo_symbol: "YYY", richtung: "steigt", horizont: "stunden", konfidenz: 0.6 }) as any] },
};

const CFG: Cfg = { tageslimitEur: 0.15, usdZuEur: 0.86, minScore: 60, minKonfidenz: 0.5, schwelleProzent: 2, stopProzent: 4,
  zielFaktor: 2, maxProLauf: 3, nachbewertungStunden: [1, 24, 120], tagesbilanz: true, sonnetAbScore: 40,
  beobachten: false, infoMeldungen: false };

function setup(opts: { cfg?: Partial<Cfg>; feed?: () => Promise<Item[]>; vorfilterFehler?: boolean; haikuLehntAb?: string;
  analysen?: Record<string, Analyse> } = {}) {
  const AN = { ...ANALYSEN, ...opts.analysen };
  const sent: string[] = [];
  const calls: string[] = [];
  let clock = new Date("2026-12-07T22:02:00Z");
  const usage = (model: string): Usage => ({ model, input: 1000, output: 200, cache_read: 0, cache_write: 0 });
  // Posts kommen 10 bis 40 Minuten vor dem Lauf, damit sie als frisch gelten
  const frisch = async () => parseTruthFeed(readFixture("truth_feed.xml"))
    .map((it, k, all) => ({ ...it, publishedAt: new Date(clock.getTime() - (all.length - k) * 10 * 60_000).toISOString() }));
  let feed: () => Promise<Item[]> = async () => [];
  const kerzen: { verlauf: (symbol: string, seit: Date) => Verlauf | null } = { verlauf: () => null };
  const deps: Deps = {
    db: makeD1(),
    claude: {
      async vorpruefung(item, context) {
        calls.push(`vorpruefung ${item.externalId} ctx=${context.split("\n").length}`);
        if (opts.vorfilterFehler) throw new Error("API ueberlastet");
        const u = usage("claude-haiku-5-5");
        if (item.externalId === opts.haikuLehntAb) return { result: null, usage: u };
        if (item.text.includes("Football")) return { result: { marktrelevant: false, grund: "Sport", themen: [], art: "meinung",
          neu: true, instrumente: [], hauptrisiko: "", begruendung: "" }, usage: u };
        return { result: { ...AN[item.externalId], marktrelevant: true, grund: "test" }, usage: u };
      },
      async analyse(item, context) {
        calls.push(`analyse ${item.externalId} ctx=${context.split("\n").length}`);
        return { result: AN[item.externalId], usage: usage("claude-sonnet-5-5") };
      },
    },
    quotes: {
      async quote(symbol): Promise<Quote> {
        const now = symbol === "NVDA" ? 99 : 100.5;
        return { symbol, priceAtPost: 100, priceNow: now, movePct: now - 100, vorlauf24h: 1.5 };
      },
      async verlauf(symbol, seit) { calls.push(`verlauf ${symbol}`); return kerzen.verlauf(symbol, seit); },
    },
    telegram: { async send(t) { sent.push(t); return true; } },
    sources: { truthsocial: () => feed(), whitehouse: async () => [], federal_register: async () => [] },
    cfg: { ...CFG, ...opts.cfg },
    clock: () => clock,
  };
  const lauf = async (iso?: string) => {
    if (iso) clock = new Date(iso);
    return new Lauf(deps, clock).run();
  };
  const status = async () => Object.fromEntries((await deps.db.prepare("SELECT external_id, status FROM items").all<any>())
    .results.map((r) => [r.external_id, r.status]));
  return { deps, sent, calls, lauf, status, kerzen, useFeed: (f?: () => Promise<Item[]>) => (feed = f ?? frisch) };
}

describe("Cloud-Ablauf", () => {
  it("erster Lauf speichert nur und meldet sich", async () => {
    const t = setup();
    t.useFeed();
    await t.lauf();
    expect(Object.values(await t.status())).toEqual(["uebersprungen", "uebersprungen", "uebersprungen", "uebersprungen"]);
    expect(t.sent.length).toBe(1);
    expect(t.sent[0]).toContain("läuft jetzt in der Cloud");
    expect(t.calls).toEqual([]);
  });

  it("analysiert neue Posts und schickt Signale", async () => {
    const t = setup();
    await t.lauf(); // Start ohne Posts
    t.useFeed();
    const log = await t.lauf("2026-12-07T22:04:00Z");
    expect(log).toContain("4 neue Eintraege");
    await t.lauf("2026-12-07T22:06:00Z"); // vierter Post im naechsten Lauf (max. 3 pro Lauf)
    // 1003 (Meinung, Haiku-Score 30) braucht kein Sonnet, 1004 (Football) ist irrelevant
    expect(await t.status()).toEqual({ "1001": "analysiert", "1002": "analysiert", "1003": "kein_kandidat", "1004": "irrelevant" });
    expect(t.calls.filter((c) => c.startsWith("analyse")).length).toBe(2);
    const signale = t.sent.slice(1);
    expect(signale.length).toBe(2);
    expect(signale[0]).toContain("NVDA");
    expect(signale[0]).toContain("Hauptrisiko");
    expect(signale[1]).toContain("VVSM.DE");
    const kosten = await t.deps.db.prepare("SELECT SUM(cost_eur) AS s, COUNT(*) AS n FROM api_costs").first<any>();
    expect(kosten.n).toBe(6); // 4x Haiku + 2x Sonnet
    expect(kosten.s).toBeGreaterThan(0);
    const gesendet = await t.deps.db.prepare("SELECT symbol, vorlauf_24h FROM signals WHERE gesendet=1 ORDER BY id").all<any>();
    expect(gesendet.results.map((r) => r.symbol)).toEqual(["NVDA", "SMH"]);
    expect(gesendet.results.every((r) => r.vorlauf_24h === 1.5)).toBe(true);
    expect(signale[0]).toContain("24 Std. davor +1,5 %");

    // Doppelte Posts im naechsten Abruf werden nicht erneut analysiert
    await t.lauf("2026-12-07T22:08:00Z");
    expect(t.calls.filter((c) => c.startsWith("vorpruefung")).length).toBe(4);

    // Nachbewertung 1 Std. spaeter (Minute 6 bzw. 36): bei geschlossener Boerse warten, dann zum ersten Kurs
    t.kerzen.verlauf = () => ({ t: [Date.parse("2026-12-07T21:55:00Z") / 1000], c: [100.5], step: 300 });
    expect((await t.lauf("2026-12-07T23:06:00Z")).join()).not.toContain("Nachbewertungen");
    t.kerzen.verlauf = () => ({ t: [Date.parse("2026-12-07T21:55:00Z") / 1000, Date.parse("2026-12-08T09:00:00Z") / 1000], c: [100.5, 101], step: 300 });
    const nb = await t.lauf("2026-12-08T09:06:00Z");
    expect(nb).toContain("2 Nachbewertungen");
    const checks = await t.deps.db.prepare("SELECT s.symbol, c.treffer FROM signal_checks c JOIN signals s ON s.id=c.signal_id ORDER BY s.id")
      .all<any>();
    expect(checks.results).toEqual([{ symbol: "NVDA", treffer: 0 }, { symbol: "SMH", treffer: 1 }]);
    await t.lauf("2026-12-08T09:36:00Z");
    expect((await t.deps.db.prepare("SELECT COUNT(*) AS n FROM signal_checks").first<number>("n"))).toBe(2);
  });

  it("gibt eine Nachbewertung ohne Kurse nach 5 Tagen auf", async () => {
    const t = setup();
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    const n = async () => (await t.deps.db.prepare("SELECT COUNT(*) AS n, COUNT(treffer) AS mit FROM signal_checks").first<any>());
    await t.lauf("2026-12-12T22:36:00Z"); // 1 Std. faellig seit unter 5 Tagen: warten
    expect(await n()).toEqual({ n: 0, mit: 0 });
    await t.lauf("2026-12-12T23:06:00Z");
    expect(await n()).toEqual({ n: 2, mit: 0 }); // nur die beiden 1-Std.-Werte, ohne Treffer oder Fehler zu zaehlen
  });

  it("lehnt Haiku ab, prueft Sonnet trotzdem", async () => {
    const t = setup({ haikuLehntAb: "1002" });
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    expect((await t.status())["1002"]).toBe("analysiert");
    expect(t.calls.some((c) => c.startsWith("analyse 1002"))).toBe(true);
  });

  it("alte Posts bekommen kein Signal", async () => {
    const t = setup();
    await t.lauf();
    t.useFeed(async () => parseTruthFeed(readFixture("truth_feed.xml"))); // Originalzeiten: 14:00 ist ueber 6 Std. alt
    await t.lauf("2026-12-07T22:04:00Z");
    expect((await t.status())["1001"]).toBe("alt");
  });

  it("stoppt am Tageslimit und meldet das einmal", async () => {
    const t = setup({ cfg: { tageslimitEur: 0 } });
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    expect(Object.values(await t.status()).filter((s) => s === "limit").length).toBe(3);
    expect(t.calls).toEqual([]);
    expect(t.sent.filter((s) => s.includes("Tageslimit")).length).toBe(1);
  });

  it("versucht es bei API-Fehlern spaeter erneut, hoechstens 3-mal", async () => {
    const t = setup({ cfg: { maxProLauf: 1 }, vorfilterFehler: true });
    await t.lauf();
    t.useFeed(async () => (await parseTruthFeed(readFixture("truth_feed.xml"))).slice(1, 2)
      .map((i) => ({ ...i, publishedAt: "2026-12-07T22:00:00.000Z" })));
    await t.lauf("2026-12-07T22:04:00Z");
    expect((await t.status())["1002"]).toBe("neu");
    await t.lauf("2026-12-07T22:06:00Z");
    await t.lauf("2026-12-07T22:08:00Z");
    expect((await t.status())["1002"]).toBe("fehler");
  });

  it("versucht einen fehlgeschlagenen Eintrag nicht im selben Lauf erneut", async () => {
    const t = setup({ vorfilterFehler: true });
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    expect(t.calls.length).toBe(1);
  });

  it("wartet auf die Archivkopie eines Bildes, hoechstens 10 Minuten", async () => {
    const t = setup();
    await t.lauf();
    const ts = (id: string) => `https://static-assets-1.truthsocial.com/x/${id}.jpg`;
    const post = (id: string, text: string, url: string): Item => ({ source: "truthsocial", externalId: id, kind: "post",
      publishedAt: "2026-12-07T22:03:00.000Z", text, url: "u", imageUrls: [url] });
    const lang = `Football ${"x".repeat(300)}`;
    const gesehen: string[] = [];
    const vor = t.deps.claude.vorpruefung;
    t.deps.claude.vorpruefung = (item, k) => {
      gesehen.push(`${item.externalId} ${item.imageUrls[0]}`);
      return vor({ ...item, text: "Football" }, k);
    };
    t.useFeed(async () => [post("a", "View image", ts("a")), post("b", "View image", ts("b")), post("c", lang, ts("c"))]);
    await t.lauf("2026-12-07T22:04:00Z");
    expect(await t.status()).toEqual({ a: "wartet_bild", b: "wartet_bild", c: "irrelevant" });
    t.useFeed(async () => [post("a", "View image", "https://archiv.test/a.jpg"), post("b", "View image", ts("b"))]);
    await t.lauf("2026-12-07T22:06:00Z");
    expect(await t.status()).toEqual({ a: "irrelevant", b: "wartet_bild", c: "irrelevant" });
    t.useFeed(async () => { throw new Error("HTTP 429"); }); // Quelle gebremst: die Frist gilt trotzdem
    await t.lauf("2026-12-07T22:12:00Z");
    expect((await t.status()).b).toBe("wartet_bild");
    await t.lauf("2026-12-07T22:14:00Z");
    expect((await t.status()).b).toBe("irrelevant");
    expect(gesehen).toEqual([`c ${ts("c")}`, "a https://archiv.test/a.jpg", `b ${ts("b")}`]);
  });

  it("gibt haengengebliebene Eintraege wieder frei", async () => {
    const t = setup();
    await t.lauf();
    await t.deps.db.prepare("INSERT INTO items(source,external_id,kind,published_at,fetched_at,text,url,status,claimed_at,tries)"
      + " VALUES('truthsocial','x','post','2026-12-07T22:00:00.000Z','2026-12-07T22:00:00.000Z','Football','u','in_arbeit','2026-12-07T22:00:00.000Z',1)").run();
    await t.lauf("2026-12-07T22:30:00Z");
    expect((await t.status())["x"]).toBe("irrelevant");
  });

  it("startet erst, wenn Truth Social erreichbar ist", async () => {
    const t = setup();
    t.useFeed(async () => { throw new Error("HTTP 503"); });
    await t.lauf();
    expect(t.sent).toEqual([]);
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    expect(Object.values(await t.status())).toEqual(["uebersprungen", "uebersprungen", "uebersprungen", "uebersprungen"]);
    expect(t.sent.length).toBe(1);
  });

  it("warnt einmal, wenn eine Quelle lange ausfaellt", async () => {
    const t = setup();
    await t.lauf();
    t.useFeed(async () => { throw new Error("HTTP 503"); });
    await t.lauf("2026-12-08T01:04:00Z"); // letzter Erfolg 22:02 -> ueber 3 Std.
    await t.lauf("2026-12-08T01:06:00Z");
    expect(t.sent.filter((s) => s.includes("nicht erreichbar")).length).toBe(1);
  });

  it("schickt um 22 Uhr eine Tagesbilanz", async () => {
    const t = setup();
    await t.lauf("2026-12-08T20:58:00Z");
    await t.lauf("2026-12-08T21:00:00Z"); // 22:00 Berlin
    await t.lauf("2026-12-08T21:02:00Z");
    const b = t.sent.filter((s) => s.includes("Tagesbilanz"));
    expect(b.length).toBe(1);
    expect(b[0]).toContain("08.12.");
    expect(b[0]).not.toContain("Papier-Bilanz"); // noch keine gepruefte Beobachtung
  });

  it("meldet im Beobachten-Modus ohne Kaufvorschlag und zieht Papier-Bilanz", async () => {
    const t = setup({ cfg: { beobachten: true } });
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    await t.lauf("2026-12-07T22:06:00Z");
    const meldungen = t.sent.slice(1);
    expect(meldungen.length).toBe(2);
    for (const m of meldungen) {
      expect(m).toContain("Beobachtung");
      expect(m).toContain("kein Kaufsignal");
      expect(m).not.toContain("Vorschlag:");
      expect(m).not.toContain("🔮");
    }
    // Nachbewertung nach 1 Std. und 1 Tag, dann Tagesbilanz mit Papier-Bilanz
    t.kerzen.verlauf = () => ({ t: ["2026-12-07T23:00:00Z", "2026-12-08T22:30:00Z"].map((x) => Date.parse(x) / 1000), c: [101, 101], step: 300 });
    await t.lauf("2026-12-07T23:06:00Z");
    await t.lauf("2026-12-08T22:36:00Z");
    await t.lauf("2026-12-08T21:00:00Z"); // 22:00 Berlin am 08.12.
    const b = t.sent.filter((s) => s.includes("Tagesbilanz"));
    expect(b.length).toBe(1);
    expect(b[0]).toContain("Beobachtungen:");
    expect(b[0]).toContain("Papier-Bilanz (gemeldete Werte, nach 1 Tag): 1 von 2 richtig");
  });

  it("kauft im Papier-Depot virtuell, auch unter Score 60, und verkauft an Ziel und Stop", async () => {
    // 1002 nennt zusaetzlich Intel mit geringer Konfidenz: nicht gemeldet, aber im Schatten-Depot
    const mitIntel = { ...ANALYSEN["1002"], instrumente: [...ANALYSEN["1002"].instrumente,
      INS({ name: "Intel", yahoo_symbol: "INTC", richtung: "steigt", konfidenz: 0.4 }) as any] };
    const t = setup({ cfg: { beobachten: true }, analysen: { "1002": mitIntel } });
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z"); // 1001 NVDA faellt, 1002 SMH und INTC steigen
    await t.lauf("2026-12-07T22:06:00Z");
    expect(t.sent.slice(1).join("\n")).not.toContain("INTC");
    const depot = await t.deps.db.prepare("SELECT d.symbol, d.einstieg, d.stop, d.ziel, d.einsatz_eur, d.eroeffnet_at, d.bis, d.status, s.gesendet"
      + " FROM depot d JOIN signals s ON s.id=d.signal_id ORDER BY d.id").all<any>();
    expect(depot.results).toEqual([
      { symbol: "SMH", einstieg: 100.5, stop: expect.closeTo(96.48, 5), ziel: expect.closeTo(108.54, 5), einsatz_eur: 1000,
        eroeffnet_at: "2026-12-07T22:04:00.000Z", bis: "2026-12-08T22:04:00.000Z", status: "offen", gesendet: 1 },
      expect.objectContaining({ symbol: "INTC", einstieg: 100.5, status: "offen", gesendet: 0 }),
    ]); // "faellt" (NVDA) nicht

    // Minute 8: Kurse pruefen. Gemeldet um 23:04 Uhr Berlin, kaufen kannst du erst ab 7:30 Uhr: noch keine Kurse
    expect(await t.lauf("2026-12-07T22:08:00Z")).toContain("Depot: 2 geprueft, 0 geschlossen");
    expect(await t.deps.db.prepare("SELECT COUNT(*) AS n FROM depot WHERE einstieg_bestaetigt=0").first<number>("n")).toBe(2);
    // Am naechsten Morgen: erste Kerze ab 7:30 Uhr (6:30 UTC) ist der Kauf
    const ab = Date.parse("2026-12-08T06:30:00Z") / 1000;
    t.kerzen.verlauf = () => ({ t: [ab], c: [100.5], step: 300 });
    await t.lauf("2026-12-08T06:38:00Z");
    expect(await t.deps.db.prepare("SELECT einstieg, eroeffnet_at, bis, einstieg_bestaetigt, letzter_kurs FROM depot WHERE symbol='SMH'").first<any>())
      .toEqual({ einstieg: 100.5, eroeffnet_at: "2026-12-08T06:35:00.000Z", bis: "2026-12-09T06:35:00.000Z", einstieg_bestaetigt: 1, letzter_kurs: 100.5 });
    t.kerzen.verlauf = (symbol) => ({ t: [ab, ab + 300, ab + 600], c: symbol === "SMH" ? [100.5, 104, 109] : [100.5, 99, 96], step: 300 });
    await t.lauf("2026-12-08T06:40:00Z"); // keine Depot-Minute
    expect(t.calls.filter((c) => c.startsWith("verlauf")).length).toBe(4);
    expect(await t.lauf("2026-12-08T06:48:00Z")).toContain("Depot: 2 geprueft, 2 geschlossen");
    const zu = await t.deps.db.prepare("SELECT symbol, status, grund, ausstieg, geschlossen_at, ergebnis_eur FROM depot ORDER BY id").all<any>();
    expect(zu.results[0]).toMatchObject({ symbol: "SMH", status: "geschlossen", grund: "ziel", ausstieg: 109, geschlossen_at: "2026-12-08T06:45:00.000Z" });
    expect(zu.results[0].ergebnis_eur).toBeCloseTo(1000 * ((109 / 100.5 - 1) * 100 - 0.1) / 100 - 10, 6); // etwa +73,58 EUR
    expect(zu.results[1]).toMatchObject({ symbol: "INTC", status: "geschlossen", grund: "stop", ausstieg: 96 }); // etwa -55,78 EUR
    await t.lauf("2026-12-08T06:58:00Z");
    expect(t.calls.filter((c) => c.startsWith("verlauf")).length).toBe(6); // geschlossene Positionen nicht mehr abrufen

    await t.lauf("2026-12-08T21:00:00Z"); // 22:00 Berlin
    const b = t.sent.filter((s) => s.includes("Tagesbilanz"));
    expect(b[0]).toContain("📒 Papier-Depot (je 1.000 € virtuell)\nGemeldet: 1 geschlossen +73,58 €\nAlle Sonnet-Werte: 2 geschlossen +17,80 €");
  });

  it("sortiert Werte ohne Kurse nach Ablauf aus", async () => {
    const t = setup({ cfg: { beobachten: true } });
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    await t.lauf("2026-12-08T22:08:00Z"); // Haltedauer vorbei, aber noch keine 3 Tage danach
    expect(await t.deps.db.prepare("SELECT status FROM depot").first<string>("status")).toBe("offen");
    expect(await t.lauf("2026-12-11T22:08:00Z")).toContain("Depot: 1 geprueft, 1 geschlossen");
    expect(await t.deps.db.prepare("SELECT status FROM depot").first<string>("status")).toBe("ohne_kurse");
  });

  it("schickt marktrelevante Posts unter der Schwelle als Info mit Einschaetzung und Kursen", async () => {
    // 1002 mit geringer Konfidenz: Sonnet prueft, bleibt aber unter Score 60
    const schwach = { ...ANALYSEN["1002"], instrumente: [{ ...ANALYSEN["1002"].instrumente[0], konfidenz: 0.45 }] };
    const t = setup({ cfg: { beobachten: true, infoMeldungen: true }, analysen: { "1002": schwach } });
    await t.lauf();
    t.useFeed();
    await t.lauf("2026-12-07T22:04:00Z");
    await t.lauf("2026-12-07T22:06:00Z");
    const m = t.sent.slice(1);
    expect(m.length).toBe(3); // 1001 Beobachtung, 1002 Info (Sonnet), 1003 Info (Haiku); 1004 Football nichts
    expect(m[0]).toContain("👀 <b>Beobachtung</b>");
    expect(m[1]).toContain("📰 <b>Info</b> · von Sonnet geprüft");
    expect(m[1]).toContain("SMH");
    expect(m[1]).toContain("In DE handelbar über: VanEck Semiconductor UCITS ETF (VVSM.DE)");
    expect(m[2]).toContain("📰 <b>Info</b> · marktrelevant · Score bis 30/100");
    expect(m[2]).toContain("YYY");
    expect(m[2]).toContain("Kurs 100,50 · seit Post +0,5 % · 24 Std. davor +1,5 %");
    expect(m[2]).toContain("schnelle Einschätzung von Haiku");
    for (const x of m.slice(1)) {
      expect(x).not.toContain("Vorschlag:");
      expect(x).toContain("kein Kaufsignal");
    }
    // Info zaehlt nicht als gesendete Beobachtung; der Sonnet-Wert "steigt" laeuft im Schatten-Depot mit
    const s = await t.deps.db.prepare("SELECT symbol, gesendet FROM signals ORDER BY id").all<any>();
    expect(s.results).toEqual([{ symbol: "NVDA", gesendet: 1 }, { symbol: "SMH", gesendet: 0 }]);
    expect(await t.deps.db.prepare("SELECT symbol FROM depot").first<string>("symbol")).toBe("SMH");
  });
});
