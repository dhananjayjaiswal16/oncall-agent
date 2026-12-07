import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { AgentGaveUp, QuotaExhausted } from "../errors.js";
import { investigate, type Result } from "../investigate.js";
import { setup } from "../setup.js";
import { SCENARIOS, type Scenario } from "./scenarios.js";
import { score, type Score } from "./score.js";

/** A typical investigation takes two to four requests. */
const EXPECTED_REQUESTS = 4;
/** Normal traffic recorded before the fault, so that the agent can tell what changed. */
const BASELINE_MS = 120_000;

const { values } = parseArgs({
  options: { only: { type: "string", multiple: true }, runs: { type: "string", default: "1" } },
});
const runs = Math.max(1, Number(values.runs) || 1);
const unknown = values.only?.filter((name) => !SCENARIOS.some((s) => s.name === name)) ?? [];
if (unknown.length) throw new Error(`unknown scenario: ${unknown.join(", ")}`);
const chosen = SCENARIOS.filter((s) => !values.only || values.only.includes(s.name));

const { modelName, model, budget, tools, root } = setup();
const needed = chosen.length * runs * EXPECTED_REQUESTS;
const left = await budget.remaining();
if (left < needed) {
  console.error(`This run may need ${needed} requests and today's budget has ${left} left.`);
  console.error("Run fewer scenarios with --only, or wait until the quota resets.");
  process.exit(1);
}

// Only ever touches this project's containers and volumes.
const compose = (...args: string[]) =>
  execFileSync("docker", ["compose", ...args], { cwd: fileURLToPath(root), stdio: "ignore" });

async function firingAlerts(): Promise<{ state: string; labels: { alertname: string } }[]> {
  const alerts = await tools.find((t) => t.name === "list_alerts")!.run({});
  return (alerts as { state: string; labels: { alertname: string } }[]).filter(
    (a) => a.state === "firing",
  );
}

async function inject(scenario: Scenario): Promise<string> {
  compose("--profile", "agent", "down", "-v");
  compose("up", "-d", "--wait");
  await sleep(BASELINE_MS);
  for (const [port, fault] of scenario.faults) {
    const response = await fetch(`http://127.0.0.1:${port}/admin/faults/${fault}`, {
      method: "POST",
    });
    if (!response.ok) throw new Error(`could not switch on ${fault}: ${response.status}`);
  }
  if (scenario.fakeAlert) return scenario.fakeAlert;

  for (const end = Date.now() + 120_000; Date.now() < end; await sleep(3000)) {
    if ((await firingAlerts()).some((a) => a.labels.alertname === scenario.alert)) {
      await sleep(15_000); // let related alerts and logs arrive
      return JSON.stringify(await firingAlerts());
    }
  }
  throw new Error(`${scenario.alert} never fired`);
}

interface Row {
  scenario: string;
  run: number;
  score?: Score;
  report?: Result["report"];
  calls?: number;
  tokens?: number;
  seconds?: number;
  /** The agent failed to produce a report. This counts against the score. */
  gaveUp?: string;
  /** Something else broke, so the run says nothing about the agent. */
  error?: string;
}

const rows: Row[] = [];
const mark = (ok: boolean) => (ok ? "ok " : "NO ");

const directory = new URL("evals/results/", root);
await mkdir(directory, { recursive: true });
const file = new URL(`${new Date().toISOString().replaceAll(":", "-")}.json`, directory);

function summary() {
  const passed = rows.filter((row) => row.score?.passed).length;
  const errors = rows.filter((row) => row.error).length;
  return { passed, scored: rows.length - errors, errors };
}

// Written after every run, so that nothing paid for with quota can be lost.
const save = () =>
  writeFile(file, JSON.stringify({ model: modelName, runs, ...summary(), rows }, null, 2));

function tearDown() {
  try {
    compose("--profile", "agent", "down", "-v");
  } catch (error) {
    console.error(`Could not stop the shop: ${(error as Error).message}`);
  }
}

process.once("SIGINT", () => {
  tearDown();
  process.exit(130);
});

console.log(`Evaluating ${modelName}: ${chosen.length} scenarios x ${runs}\n`);
console.log("scenario             category service evidence action  calls  tokens  time");
execFileSync("docker", ["compose", "build"], { cwd: fileURLToPath(root), stdio: "ignore" });
try {
  for (const scenario of chosen) {
    for (let run = 1; run <= runs; run++) {
      const name = scenario.name.padEnd(20);
      try {
        const alert = await inject(scenario);
        const started = Date.now();
        const result = await investigate(model, tools, alert);
        const marks = score(scenario, result);
        const seconds = Math.round((Date.now() - started) / 1000);
        rows.push({
          scenario: scenario.name,
          run,
          score: marks,
          report: result.report,
          calls: result.modelCalls,
          tokens: result.tokens,
          seconds,
        });
        console.log(
          `${name} ${mark(marks.category)}      ${mark(marks.service)}     ` +
            `${mark(marks.evidence)}      ${mark(marks.action)}     ` +
            `${String(result.modelCalls).padEnd(6)} ${String(result.tokens).padEnd(7)} ${seconds}s`,
        );
      } catch (error) {
        const message = (error as Error).message.slice(0, 200);
        const gaveUp = error instanceof AgentGaveUp;
        rows.push({
          scenario: scenario.name,
          run,
          ...(gaveUp ? { gaveUp: message } : { error: message }),
        });
        console.log(`${name} ${gaveUp ? "FAIL " : "ERROR"} ${message}`);
        if (error instanceof QuotaExhausted) throw error;
      }
      await save();
    }
  }
} finally {
  await save();
  tearDown();
  const { passed, scored, errors } = summary();
  console.log(`\nPassed ${passed} of ${scored} scored runs, ${errors} errors.`);
  console.log(`${await budget.remaining()} of ${budget.perDay} requests left today.`);
  console.log(`Details: ${fileURLToPath(file)}`);
}
