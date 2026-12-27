/**
 * npm run eval -w @postbox/server
 *
 * Runs the AI eval set against the provider your environment picks (see
 * docs/AI.md). With ANTHROPIC_API_KEY set that's Claude, and each run makes
 * about 16 small requests, billed to your key. Without one it uses the fake
 * provider and checks only Postbox's own plumbing.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { createLlm } from "../ai/index.js";
import { loadConfig } from "../config.js";
import { cases } from "./cases.js";
import { runEval } from "./harness.js";

const config = loadConfig({ JWT_SECRET: "eval-only-secret-0000", ...process.env });
const provider = createLlm({ ...config, NODE_ENV: "development" });
if (!provider) throw new Error("AI_PROVIDER=off: nothing to evaluate.");
console.log(`Evaluating with ${provider.name}${provider.name === "claude" ? ` (${config.AI_MODEL})` : ""}\n`);

const report = await runEval(cases, provider);
for (const r of report.results) {
  const marks = r.checks.map((c) => ({ pass: "✓", fail: "✗", skip: "·" })[c.status]).join("");
  console.log(`${marks.padEnd(8)} ${r.id}`);
  for (const c of r.checks.filter((c) => c.status === "fail")) console.log(`           ${c.check.kind}: ${c.detail}`);
}
console.log(`\n${report.passed} passed, ${report.failed} failed, ${report.skipped} skipped (need a real model)`);
mkdirSync("evals-out", { recursive: true });
writeFileSync("evals-out/latest.json", JSON.stringify({ provider: provider.name, model: config.AI_MODEL, ...report }, null, 2));
process.exit(report.failed ? 1 : 0);
