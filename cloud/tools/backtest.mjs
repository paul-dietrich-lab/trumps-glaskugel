// Startet den Backtest: baut backtest/run.ts mit esbuild und fuehrt es mit Node aus.
// Wenn Avast HTTPS prueft, wird das Zertifikatspaket der PC-Version automatisch mitgegeben.
import { build } from "esbuild";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { resolve } from "node:path";

const out = resolve(".backtest", "run.mjs");
await build({ entryPoints: ["backtest/run.ts"], bundle: true, platform: "node", format: "esm", target: "node22",
  outfile: out, packages: "external", logLevel: "error" });
const env = { ...process.env };
const ca = resolve("..", "data", "ca-bundle.pem");
if (existsSync(ca) && !env.NODE_EXTRA_CA_CERTS) env.NODE_EXTRA_CA_CERTS = ca;
const p = spawn(process.execPath, ["--no-warnings", out, ...process.argv.slice(2)], { stdio: "inherit", env });
p.on("exit", (code) => process.exit(code ?? 1));
