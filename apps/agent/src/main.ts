import { investigate } from "./investigate.js";
import { setup } from "./setup.js";

const { modelName, model, budget, tools } = setup();

let alert = process.argv.slice(2).join(" ");
if (!alert) {
  let firing: { state: string }[];
  try {
    firing = (await tools.find((t) => t.name === "list_alerts")!.run({})) as typeof firing;
  } catch {
    console.error("Could not reach Prometheus. Is the shop running? Start it with: npm run up");
    process.exit(1);
  }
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
  model,
  tools,
  alert,
  ({ call, tool, args, failed }) =>
    console.log(`  ${call} ${tool} ${JSON.stringify(args)}${failed ? "  (failed)" : ""}`),
);

console.log(`\nCause (${report.confidence} confidence): ${report.cause}\n\nEvidence:`);
for (const item of report.evidence) console.log(`  [${item.call}] ${item.finding}`);
console.log(`\nSuggested action (${report.action}): ${report.suggestedAction}`);
console.log(
  `\n${modelCalls} model calls, ${tokens} tokens, ${Math.round((Date.now() - started) / 1000)}s`,
);
console.log(`${await budget.remaining()} of ${budget.perDay} requests left in today's budget`);
