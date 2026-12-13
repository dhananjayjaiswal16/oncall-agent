import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { createAgent } from "@oncall/agent/agent";
import { loadAgentConfig, REPO_ROOT } from "@oncall/agent/config";
import { AgentGaveUp, QuotaExhausted, RequestRejected } from "@oncall/agent/errors";
import { investigate } from "@oncall/agent/investigate";
import { formatRow, ResultsFile, summarise, TABLE_HEADER, type Outcome } from "./results.js";
import { SCENARIOS, type Scenario } from "./scenarios.js";
import { score } from "./score.js";
import { ShopEnvironment } from "./shop-environment.js";

/** A typical investigation takes two to four requests. */
const EXPECTED_REQUESTS = 4;

function readArguments() {
  const { values } = parseArgs({
    options: { only: { type: "string", multiple: true }, runs: { type: "string", default: "1" } },
  });
  if (!/^[1-9]\d*$/.test(values.runs)) throw new Error("--runs must be a positive whole number");
  const unknown = values.only?.filter((name) => !SCENARIOS.some((s) => s.name === name)) ?? [];
  if (unknown.length) throw new Error(`unknown scenario: ${unknown.join(", ")}`);
  return {
    runs: Number(values.runs),
    scenarios: SCENARIOS.filter((s) => !values.only || values.only.includes(s.name)),
  };
}

const { runs, scenarios } = readArguments();
const { modelName, model, budget, tools, prometheus } = createAgent(loadAgentConfig(process.env));

const needed = scenarios.length * runs * EXPECTED_REQUESTS;
const left = await budget.remaining();
if (left < needed) {
  console.error(`This run may need ${needed} requests and today's budget has ${left} left.`);
  console.error("Run fewer scenarios with --only, or wait until the quota resets.");
  process.exit(1);
}

const shop = new ShopEnvironment(fileURLToPath(REPO_ROOT), prometheus);
const results = new ResultsFile(new URL("evals/results/", REPO_ROOT), { model: modelName, runs });

async function evaluate(scenario: Scenario): Promise<Outcome> {
  const alert = await shop.reproduce(scenario);
  const started = Date.now();
  const result = await investigate(model, tools, alert);
  return {
    kind: "scored",
    score: score(scenario, result),
    report: result.report,
    calls: result.modelCalls,
    tokens: result.tokens,
    seconds: Math.round((Date.now() - started) / 1000),
  };
}

process.once("SIGINT", () => {
  shop.stop();
  process.exit(130);
});

console.log(`Evaluating ${modelName}: ${scenarios.length} scenarios x ${runs}\n`);
console.log(TABLE_HEADER);
shop.build();
try {
  for (const scenario of scenarios) {
    for (let run = 1; run <= runs; run++) {
      let failure: unknown;
      const outcome = await evaluate(scenario).catch((error: Error): Outcome => {
        failure = error;
        const kind = error instanceof AgentGaveUp ? "gave_up" : "error";
        return { kind, message: error.message.slice(0, 200) };
      });
      const row = { scenario: scenario.name, run, ...outcome };
      console.log(formatRow(row));
      await results.add(row);
      // Every later scenario would fail the same way.
      if (failure instanceof QuotaExhausted || failure instanceof RequestRejected) throw failure;
    }
  }
} finally {
  await results.save();
  shop.stop();
  const { passed, scored, errors } = summarise(results.rows);
  console.log(`\nPassed ${passed} of ${scored} scored runs, ${errors} errors.`);
  console.log(`${await budget.remaining()} of ${budget.perDay} requests left today.`);
  console.log(`Details: ${fileURLToPath(results.path)}`);
}
