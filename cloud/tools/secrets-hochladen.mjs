// Laedt die drei Schluessel aus ../.env als Cloudflare-Secrets hoch.
// Die Werte werden nie angezeigt: sie gehen nur ueber die Standardeingabe an "wrangler secret bulk".
import { readFileSync } from "node:fs";
import { spawn } from "node:child_process";

const NAMEN = ["ANTHROPIC_API_KEY", "TELEGRAM_BOT_TOKEN", "TELEGRAM_CHAT_ID"];
const pfad = new URL("../../.env", import.meta.url);
const werte = {};
for (const zeile of readFileSync(pfad, "utf8").replace(/^﻿/, "").split(/\r?\n/)) {
  const m = zeile.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/);
  if (m && NAMEN.includes(m[1])) werte[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
}
const fehlt = NAMEN.filter((n) => !werte[n]);
if (fehlt.length) {
  console.error(`In .env fehlt: ${fehlt.join(", ")}`);
  process.exit(1);
}
const p = spawn("npx", ["wrangler", "secret", "bulk"], { stdio: ["pipe", "inherit", "inherit"], shell: process.platform === "win32" });
p.stdin.end(JSON.stringify(werte));
p.on("exit", (code) => {
  console.log(code === 0 ? `Hochgeladen: ${NAMEN.join(", ")} (Werte nicht angezeigt)` : "Hochladen fehlgeschlagen");
  process.exit(code ?? 1);
});
