// Restarts and a worker crash against the running stack, with a fake model, so it costs nothing.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { processes, scratchDatabase, waitFor } from "./lib/harness.mjs";

const compose = (...args) => execFileSync("docker", ["compose", ...args], { encoding: "utf8" });

const API = "http://127.0.0.1:4199";

const model = { hang: true, requests: 0 };
const fake = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    model.requests++;
    const looked = body.includes("functionResponse");
    // Never answering the second request leaves the worker in the middle of an investigation.
    if (looked && model.hang) return;
    const report = {
      cause: "a test cause",
      category: "bad_deploy",
      service: "orders",
      action: "rollback",
      evidence: [{ call: "c1", finding: "seen" }],
      confidence: "low",
      suggestedAction: "roll back",
    };
    const functionCall = looked
      ? { name: "submit_report", args: report }
      : { name: "list_alerts", args: {} };
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ candidates: [{ content: { parts: [{ functionCall }] } }] }));
  });
});

const run = processes({ REDIS_URL: "redis://127.0.0.1:4121/1", INVESTIGATE_DELAY_MS: "0" });
const { stop } = run;
let database;
const start = (file, env) =>
  run.start([`apps/server/dist/${file}.js`], { DATABASE_URL: database.url, ...env });

async function follow(path, onSnapshot) {
  const response = await fetch(`${API}${path}`);
  let buffer = "";
  try {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      buffer += chunk;
      for (let end; (end = buffer.indexOf("\n\n")) >= 0; buffer = buffer.slice(end + 2)) {
        const message = buffer.slice(0, end);
        const data = /^data: (.*)$/m.exec(message)?.[1];
        if (message.includes("event: snapshot")) onSnapshot(JSON.parse(data));
      }
    }
  } catch {
    // The API is stopped at the end of the test.
  }
}

const get = async (path) => (await fetch(`${API}${path}`)).json();
const startsAt = new Date().toISOString();
const send = (status) =>
  fetch(`${API}/webhooks/alertmanager`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      alerts: [
        {
          fingerprint: "test1",
          status,
          startsAt,
          endsAt: new Date().toISOString(),
          labels: { alertname: "HighErrorRate", service: "orders" },
        },
      ],
    }),
  });

if (compose("--profile", "agent", "ps", "--status", "running", "--services").includes("worker\n")) {
  console.error("Stop the worker first, or it may take this test's jobs: npm run down");
  process.exit(1);
}

const scratch = await mkdtemp(join(tmpdir(), "oncall-"));
try {
  database = await scratchDatabase();
  await new Promise((resolve) => fake.listen(0, "127.0.0.1", resolve));

  const apiEnv = { PORT: "4199" };
  let api = start("api", apiEnv);
  await waitFor("the API", () => get("/health").then((h) => h.ok));

  const responses = await Promise.all(Array.from({ length: 20 }, () => send("firing")));
  assert.ok(responses.every((r) => r.status === 202));
  assert.equal((await get("/incidents")).length, 1);
  console.log("PASS 20 copies of an alert at once open one incident");

  await stop(api);
  // Lose the queued job on purpose: the worker must find the incident in the database.
  compose("exec", "-T", "queue", "redis-cli", "-n", "1", "flushdb");
  compose("restart", "store", "queue");
  compose("up", "-d", "--wait", "store", "queue");
  api = start("api", apiEnv);
  await waitFor("the API", () => get("/health").then((h) => h.ok));
  assert.equal((await get("/incidents/1")).status, "open");
  console.log("PASS the incident survives a restart of the API, database and queue");

  const workerEnv = {
    GEMINI_API_KEY: "fake",
    GEMINI_BASE_URL: `http://127.0.0.1:${fake.address().port}`,
    USAGE_FILE: join(scratch, "usage.json"),
    PROMETHEUS_URL: "http://127.0.0.1:4191",
    LOKI_URL: "http://127.0.0.1:4110",
  };
  // Follows the incident the whole way through, as a browser would.
  const seen = [];
  void follow("/incidents/1/events", (incident) =>
    seen.push(`${incident.status} ${incident.steps.length}`),
  );

  await waitFor("the live view", async () => seen.includes("open 0"));

  const doomed = start("worker", workerEnv);
  await waitFor("the first step", async () => (await get("/incidents/1")).steps.length === 1);
  await waitFor("the hanging request", async () => model.requests === 2);
  await stop(doomed, "SIGKILL");
  assert.equal((await get("/incidents/1")).status, "investigating");

  model.hang = false;
  start("worker", workerEnv);
  console.log("... waiting for the queue to notice the dead worker (about a minute)");
  const done = await waitFor(
    "the report",
    async () => {
      const incident = await get("/incidents/1");
      return incident.status === "reported" && incident;
    },
    150_000,
  );
  assert.equal(done.attempts, 2);
  assert.equal(done.steps.length, 1);
  assert.equal(done.report.action, "rollback");
  console.log("PASS another worker finishes an investigation after a crash");

  // Changes that arrive together are sent as one, so wait before making the next.
  await waitFor("the live view to show the report", async () => seen.includes("reported 1"));
  await send("resolved");
  assert.equal((await get("/incidents/1")).status, "resolved");
  console.log("PASS the incident closes when its alert resolves");

  await waitFor("the live view to catch up", async () => seen.at(-1) === "resolved 1");
  assert.ok(seen.includes("investigating 1"), `the live view skipped a step: ${seen.join(", ")}`);
  console.log("PASS the live view followed the investigation");
} catch (error) {
  console.error(run.tail());
  throw error;
} finally {
  await run.stopAll();
  fake.closeAllConnections();
  fake.close();
  await rm(scratch, { recursive: true, force: true });
  await database?.drop();
}
