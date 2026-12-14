import Anthropic from "@anthropic-ai/sdk";
// Cloudflare Worker: laeuft per Zeitplan alle 2 Minuten, auch wenn dein PC aus ist.
import { Claude } from "./claude";
import { ladeDashboard, renderDashboard } from "./dashboard";
import { costForDay, getState } from "./db";
import { Quotes } from "./market";
import { Lauf, type Cfg, type Deps } from "./pipeline";
import { fetchFederalRegister, fetchTruth, fetchWhiteHouse } from "./sources";
import { Telegram } from "./telegram";
import { berlin, berlinDay } from "./time";

export interface Env {
  DB: D1Database;
  ANTHROPIC_API_KEY: string;
  TELEGRAM_BOT_TOKEN: string;
  TELEGRAM_CHAT_ID: string;
  VORFILTER_MODELL: string; ANALYSE_MODELL: string; ANALYSE_EFFORT: string;
  TAGESLIMIT_EUR: string; USD_ZU_EUR: string; MIN_SCORE: string; MIN_KONFIDENZ: string;
  EINGEPREIST_SCHWELLE_PROZENT: string; STOP_LOSS_PROZENT: string; ZIEL_FAKTOR: string;
  MAX_EINTRAEGE_PRO_LAUF: string; NACHBEWERTUNG_STUNDEN?: string; TAGESBILANZ?: string; SONNET_AB_SCORE?: string; MODUS?: string; INFO_MELDUNGEN?: string; MONATSBUDGET_EUR?: string;
}

export function cfgAus(env: Env): Cfg {
  const n = (v: string | undefined, def: number) => (v !== undefined && v !== "" && Number.isFinite(Number(v)) ? Number(v) : def);
  return {
    tageslimitEur: n(env.TAGESLIMIT_EUR, 0.15), usdZuEur: n(env.USD_ZU_EUR, 0.86), minScore: n(env.MIN_SCORE, 60),
    minKonfidenz: n(env.MIN_KONFIDENZ, 0.5), schwelleProzent: n(env.EINGEPREIST_SCHWELLE_PROZENT, 2),
    stopProzent: n(env.STOP_LOSS_PROZENT, 4), zielFaktor: n(env.ZIEL_FAKTOR, 2), maxProLauf: n(env.MAX_EINTRAEGE_PRO_LAUF, 3),
    nachbewertungStunden: (env.NACHBEWERTUNG_STUNDEN ?? "1,24,120").split(",").map(Number).filter((x) => x > 0),
    tagesbilanz: (env.TAGESBILANZ ?? "ja") !== "nein",
    sonnetAbScore: n(env.SONNET_AB_SCORE, 40),
    beobachten: (env.MODUS ?? "beobachten") !== "signal",
    infoMeldungen: (env.INFO_MELDUNGEN ?? "ja") !== "nein",
  };
}

function deps(env: Env): Deps {
  const client = new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, maxRetries: 1, timeout: 120_000 });
  return {
    db: env.DB,
    claude: new Claude(client, env.VORFILTER_MODELL, env.ANALYSE_MODELL, env.ANALYSE_EFFORT),
    quotes: new Quotes(),
    telegram: new Telegram(env.TELEGRAM_BOT_TOKEN, env.TELEGRAM_CHAT_ID),
    sources: { truthsocial: fetchTruth, whitehouse: fetchWhiteHouse, federal_register: fetchFederalRegister },
    cfg: cfgAus(env),
  };
}

export default {
  async scheduled(controller, env) {
    if (!env.ANTHROPIC_API_KEY || !env.TELEGRAM_BOT_TOKEN || !env.TELEGRAM_CHAT_ID) {
      console.log("Schluessel fehlen noch (npm run secrets), Lauf uebersprungen");
      return;
    }
    const log = await new Lauf(deps(env), new Date(controller.scheduledTime)).run();
    if (log.length) console.log(log.join(" | "));
  },

  // Kleine Statusseite (/) und Dashboard (/dashboard) fuer das Handy. Keine Schluessel, keine persoenlichen Daten.
  async fetch(request, env) {
    const pfad = new URL(request.url).pathname;
    const text = (t: string) => new Response(t, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" } });
    if (pfad === "/kurs-test") {
      const p = await new Quotes().priceNow("^GSPC");
      return text(p ? `Yahoo-Kurse: erreichbar (S&P 500: ${p.toFixed(2)})` : "Yahoo-Kurse: von hier aus nicht erreichbar");
    }
    if (pfad === "/dashboard") {
      const cfg = cfgAus(env);
      const budget = Number(env.MONATSBUDGET_EUR ?? 5);
      const daten = await ladeDashboard(env.DB, new Date(), {
        beobachten: cfg.beobachten, tageslimit: cfg.tageslimitEur, monatBudget: Number.isFinite(budget) ? budget : 5,
        stopProzent: cfg.stopProzent, zielFaktor: cfg.zielFaktor,
      });
      return new Response(renderDashboard(daten, new Date()), {
        headers: {
          "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "x-robots-tag": "noindex, nofollow",
          "content-security-policy": "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
          "referrer-policy": "no-referrer",
        },
      });
    }
    if (pfad !== "/") return new Response("Nicht gefunden", { status: 404 });
    const now = new Date();
    const letzter = await getState(env.DB, "letzter_lauf");
    const kosten = await costForDay(env.DB, berlinDay(now));
    const signale = await env.DB.prepare("SELECT COUNT(*) AS n FROM signals WHERE gesendet=1 AND created_at>=?")
      .bind(new Date(now.getTime() - 7 * 86_400_000).toISOString()).first<number>("n");
    const alterMin = letzter ? Math.round((now.getTime() - Date.parse(letzter)) / 60_000) : null;
    const ok = alterMin !== null && alterMin <= 10;
    const zeilen = [
      ok ? "🟢 Glaskugel läuft" : "🔴 Glaskugel: kein Lauf in den letzten 10 Minuten",
      `Letzter Lauf: ${letzter ? `${berlin(new Date(letzter)).ddmm} ${berlin(new Date(letzter)).hhmm} Uhr (vor ${alterMin} Min.)` : "noch keiner"}`,
      `Claude-Kosten heute: ${kosten.toFixed(3).replace(".", ",")} € von ${cfgAus(env).tageslimitEur.toFixed(2).replace(".", ",")} €`,
      `Gesendete Beobachtungen (7 Tage): ${signale ?? 0}`,
      "Dashboard: /dashboard",
    ];
    return text(zeilen.join("\n"));
  },
} satisfies ExportedHandler<Env>;
