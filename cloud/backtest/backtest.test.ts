// Backtest ohne Netz und ohne Kosten: erfundene Posts, Schein-Batches, Schein-Kurse.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { Backtest, oeffneDb } from "./run";
import { bewerte, kennzahl, kontextFuer, strategie, wilson, wochenFenster, type Chart, type Post, type Zeile } from "./logic";

const FEED = readFileSync(new URL("../../tests/fixtures/truth_feed.xml", import.meta.url), "utf8");
const INS = (o: object) => ({ typ: "aktie", horizont: "1_tag", in_de_handelbar: true, handelbare_alternative: "", ...o });
const ANALYSEN: Record<string, any> = {
  "1001": { themen: ["Zoelle"], art: "drohung", neu: true, hauptrisiko: "r", begruendung: "b",
    instrumente: [INS({ name: "NVIDIA", yahoo_symbol: "NVDA", richtung: "faellt", konfidenz: 0.8 })] },
  "1002": { themen: ["Zoelle"], art: "umgesetzte_massnahme", neu: true, hauptrisiko: "r", begruendung: "b",
    instrumente: [INS({ name: "Intel", yahoo_symbol: "INTC", richtung: "steigt", konfidenz: 0.75, horizont: "mehrere_tage" })] },
  "1003": { themen: ["Firma Y"], art: "meinung", neu: true, hauptrisiko: "r", begruendung: "b",
    instrumente: [INS({ name: "Firma Y", yahoo_symbol: "YYY", richtung: "steigt", konfidenz: 0.6 })] },
};

/** Stuendliche Kerzen ab 07.12.2026, 0 Uhr UTC, 10 Tage lang. */
function chart(proStunde: number): Chart {
  const t0 = Date.parse("2026-12-07T00:00:00Z") / 1000;
  const t: number[] = [], c: number[] = [];
  for (let i = 0; i < 240; i++) { t.push(t0 + i * 3600); c.push(100 * (1 + proStunde) ** i); }
  return { t, c };
}
const yahoo = (ch: Chart) => ({ chart: { result: [{ timestamp: ch.t, indicators: { quote: [{ close: ch.c }] } }] } });

function umgebung() {
  const db = oeffneDb(":memory:");
  const batches = new Map<string, any[]>();
  const log: string[] = [];
  const antwort = (req: any) => {
    const text = req.params.messages[0].content.at(-1).text;
    const id = text.match(/realDonaldTrump\/(\d+)/)![1];
    const hatBild = req.params.messages[0].content.some((b: any) => b.type === "image");
    if (id === "1003" && hatBild) {
      return { custom_id: req.custom_id, result: { type: "errored", error: { type: "error",
        error: { type: "invalid_request_error", message: "Unable to download the file. Please verify the URL and try again." } } } };
    }
    const haiku = req.params.model.includes("haiku");
    const body = haiku
      ? (text.includes("Football") ? { marktrelevant: false, grund: "Sport", themen: [], art: "meinung", neu: true, instrumente: [],
        hauptrisiko: "", begruendung: "" } : { ...ANALYSEN[id], marktrelevant: true, grund: "g" })
      : ANALYSEN[id];
    return { custom_id: req.custom_id, result: { type: "succeeded", message: { model: req.params.model, stop_reason: "end_turn",
      content: [{ type: "text", text: JSON.stringify(body) }], usage: { input_tokens: 8000, output_tokens: 800 } } } };
  };
  const client = { messages: { batches: {
    create: async ({ requests }: any) => { const id = `b${batches.size + 1}`; batches.set(id, requests); return { id }; },
    retrieve: async (id: string) => ({ id, processing_status: "ended", request_counts: {} }),
    results: async (id: string) => (async function* () { for (const r of batches.get(id)!) yield antwort(r); })(),
  } } };
  const fetcher = async (url: string) => {
    if (url.includes("trumpstruth")) return new Response(url.includes("2026-12-07") ? FEED : "<rss></rss>");
    const sym = decodeURIComponent(url.split("/chart/")[1].split("?")[0]);
    if (sym === "YYY") return new Response("nicht gefunden", { status: 404 });
    return Response.json(yahoo(chart(sym === "NVDA" ? -0.002 : sym === "^GSPC" ? 0.0005 : 0.002)));
  };
  const bt = new Backtest({ db, client, fetcher, log: (s) => log.push(s), warte: async () => {}, ordner: "/tmp" });
  return { db, bt, batches, log };
}

describe("Backtest-Logik", () => {
  it("teilt den Zeitraum in Wochen", () => {
    expect(wochenFenster("2026-07-01", "2026-07-20")).toEqual([["2026-07-01", "2026-07-07"], ["2026-07-08", "2026-07-14"], ["2026-07-15", "2026-07-20"]]);
  });

  it("nutzt als Kontext nur fruehere Posts", () => {
    const p = (id: number, t: string) => ({ id, external_id: String(id), published_at: t, kind: "post", text: `Post ${id}`, url: "", image_urls: "[]" }) as Post;
    const posts = [p(1, "2026-07-01T10:00:00Z"), p(2, "2026-07-01T11:00:00Z"), p(3, "2026-07-01T12:00:00Z")];
    const k = kontextFuer(posts, 1);
    expect(k).toContain("Post 1");
    expect(k).not.toContain("Post 3");
    expect(kontextFuer(posts, 0)).toBe("(keine)");
  });

  it("schneidet im Kontext kein Emoji in der Mitte durch", () => {
    const text = "x".repeat(219) + "🇺🇸 America";
    const posts = [{ id: 1, external_id: "1", published_at: "2026-07-01T10:00:00Z", kind: "post", text, url: "", image_urls: "[]" } as Post];
    const k = kontextFuer(posts, 1);
    expect(k.endsWith("x")).toBe(true);
    expect(JSON.stringify(k)).not.toMatch(/\\ud83c/i);
  });

  it("bewertet Einstieg, Renditen und Stop", () => {
    const b = bewerte(chart(0.01), "2026-12-07T00:30:00Z", "steigt", "1_tag");
    expect(b.einstieg).toBeCloseTo(100); // Kerze 0 endet 01:00, nach Post + 5 Min.
    expect(b.renditen[1]).toBeCloseTo(1, 1);
    expect(b.trade?.grund).toBe("ziel"); // +8 % nach etwa 8 Stunden
    const f = bewerte(chart(-0.01), "2026-12-07T00:30:00Z", "steigt", "1_tag");
    expect(f.trade?.grund).toBe("stop");
    const s = bewerte(chart(-0.01), "2026-12-07T00:30:00Z", "faellt", "1_tag");
    expect(s.renditen[24]!).toBeGreaterThan(0); // fallender Kurs = Treffer fuer "faellt"
    expect(s.trade).toBeNull(); // keine Leerverkaeufe
  });

  it("rechnet Trefferquote, Vertrauensbereich und Strategie", () => {
    const z = (r: number, t: number | null): Zeile => ({ post_id: 1, quelle: "sonnet", art: "drohung", neu: true, symbol: "X", richtung: "steigt",
      horizont: "1_tag", konfidenz: 0.8, score: 60, eingepreist: false, renditen: { 24: r }, benchmark: { 24: 0 },
      trade: t === null ? null : { rendite: t, grund: "zeit" } });
    const k = kennzahl([z(1, 1), z(-1, -1), z(2, 2), z(3, 3)], 24);
    expect(k.n).toBe(4);
    expect(k.trefferquote).toBe(0.75);
    expect(k.mittel).toBeCloseTo(1.25);
    const [lo, hi] = wilson(3, 4);
    expect(lo).toBeLessThan(0.5); // bei 4 Faellen nicht von Zufall zu unterscheiden
    expect(hi).toBeGreaterThan(0.9);
    expect(strategie([z(1, 1), z(-1, -1)]).gewinnEur).toBe(-22); // 1000 € x (0,9 % - 1,1 %) - 4 x 5 €
  });
});

describe("Backtest-Ablauf", () => {
  it("laedt, prueft in zwei Stufen, holt Kurse und wertet aus", async () => {
    const { db, bt, batches, log } = umgebung();
    expect(await bt.laden("2026-12-07", "2026-12-08")).toBe(4);
    expect(await bt.laden("2026-12-07", "2026-12-08")).toBe(0); // keine Doppelten

    expect(await bt.stufe("haiku", false)).toBe("nicht_bestaetigt");
    expect(batches.size).toBe(0);
    expect(await bt.stufe("haiku", true)).toBe("fertig");
    const h1 = db.prepare("SELECT COUNT(*) n FROM ergebnisse WHERE stufe='haiku' AND ok=1").get() as any;
    expect(h1.n).toBe(3); // 1003 scheitert am Bild
    expect(await bt.stufe("haiku", true)).toBe("fertig"); // Wiederholung ohne Bild
    expect(batches.get("b2")!.map((r: any) => r.custom_id)).toEqual([expect.stringMatching(/^haiku-\d+-ob$/)]);

    expect(await bt.stufe("sonnet", true)).toBe("fertig");
    const sonnet = batches.get("b3")!;
    expect(sonnet.length).toBe(2); // 1001 und 1002; 1003 ist Meinung mit Score 30, 1004 irrelevant
    expect(sonnet[0].params.fallbacks).toBeUndefined(); // im Batch nicht erlaubt
    expect(sonnet[0].params.output_config.effort).toBe("medium");

    expect(await bt.kurse()).toBe(4); // ^GSPC, NVDA, INTC, YYY
    const { md, json } = bt.auswertung();
    expect(json.posts).toBe(4);
    expect(json.signale).toBe(2);
    const sig = json.tabelle[0];
    expect(sig[24].n).toBe(2);
    expect(sig[24].trefferquote).toBe(1); // NVDA faellt wirklich, INTC steigt wirklich
    expect(json.strategie.trades).toBe(1); // nur der Kauf (INTC)
    expect(md).toContain("Backtest Trumps Glaskugel");
    expect(json.kostenEur).toBeGreaterThan(0);
    expect(log.some((l) => l.includes("YYY: nicht verfuegbar"))).toBe(true);
  });

  it("haelt die Kostenobergrenze ein", async () => {
    const { db, bt, batches } = umgebung();
    await bt.laden("2026-12-07", "2026-12-08");
    db.prepare("INSERT INTO ergebnisse(post_id,stufe,ok,cost_eur) VALUES(999,'haiku',1,7.999)").run();
    expect(await bt.stufe("haiku", true)).toBe("zu_teuer");
    expect(batches.size).toBe(0);
  });
});
