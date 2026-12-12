import { createAgent } from "./agent.js";
import type { Prometheus } from "./clients/prometheus.js";
import { loadAgentConfig } from "./config.js";
import { investigate } from "./investigate.js";

async function firingAlert(prometheus: Prometheus): Promise<string | undefined> {
  const firing = await prometheus.firingAlerts().catch((cause: unknown) => {
    throw new Error("Could not reach Prometheus. Start the shop with: npm run up", { cause });
  });
  return firing.length ? JSON.stringify(firing) : undefined;
}

const { modelName, model, budget, tools, prometheus } = createAgent(loadAgentConfig(process.env));
const alert = process.argv.slice(2).join(" ") || (await firingAlert(prometheus));

if (!alert) {
  console.log("No alerts are firing.");
} else {
  console.log(`Investigating with ${modelName}\n`);
  const started = Date.now();
  const { report, modelCalls, tokens } = await investigate(model, tools, alert, {
    onStep: ({ call, tool, args, failed }) =>
      console.log(`  ${call} ${tool} ${JSON.stringify(args)}${failed ? "  (failed)" : ""}`),
  });

  console.log(`\nCause (${report.confidence} confidence): ${report.cause}\n\nEvidence:`);
  for (const item of report.evidence) console.log(`  [${item.call}] ${item.finding}`);
  console.log(`\nSuggested action (${report.action}): ${report.suggestedAction}`);
  const seconds = Math.round((Date.now() - started) / 1000);
  console.log(`\n${modelCalls} model calls, ${tokens} tokens, ${seconds}s`);
  console.log(`${await budget.remaining()} of ${budget.perDay} requests left in today's budget`);
}
