import { fileURLToPath } from "node:url";
import { DailyBudget, defaultLimits } from "./budget.js";
import { Gemini } from "./gemini.js";
import { investigate } from "./investigate.js";
import { createTools } from "./tools.js";

const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) throw new Error("GEMINI_API_KEY is not set. Put it in .env at the repo root.");

const modelName = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
const limits = defaultLimits(modelName);
const budget = new DailyBudget(
  fileURLToPath(new URL("../../../.usage.json", import.meta.url)),
  modelName,
  Number(process.env.GEMINI_DAILY_BUDGET) || limits.perDay,
);
let used = 0;
const tools = createTools({
  prometheusUrl: process.env.PROMETHEUS_URL ?? "http://127.0.0.1:4191",
  lokiUrl: process.env.LOKI_URL ?? "http://127.0.0.1:4110",
  runbookDir: fileURLToPath(new URL("../../../runbooks", import.meta.url)),
});

let alert = process.argv.slice(2).join(" ");
if (!alert) {
  const firing = (await tools.find((t) => t.name === "list_alerts")!.run({})) as {
    state: string;
  }[];
  const active = firing.filter((a) => a.state === "firing");
  if (!active.length) {
    console.log("No alerts are firing.");
    process.exit(0);
  }
  alert = JSON.stringify(active);
}

console.log(`Investigating with ${modelName}\n`);
const started = Date.now();
const { report, modelCalls, tokens } = await investigate(
  new Gemini({
    apiKey,
    model: modelName,
    minIntervalMs: limits.minIntervalMs,
    beforeRequest: async () => (used = await budget.take()),
  }),
  tools,
  alert,
  ({ call, tool, args, failed }) =>
    console.log(`  ${call} ${tool} ${JSON.stringify(args)}${failed ? "  (failed)" : ""}`),
);

console.log(`\nCause (${report.confidence} confidence): ${report.cause}\n\nEvidence:`);
for (const item of report.evidence) console.log(`  [${item.call}] ${item.finding}`);
console.log(`\nSuggested action: ${report.suggestedAction}`);
console.log(
  `\n${modelCalls} model calls, ${tokens} tokens, ${Math.round((Date.now() - started) / 1000)}s`,
);
console.log(`${used} of ${budget.perDay} requests in today's budget used`);
