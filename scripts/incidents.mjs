// Checks that incidents survive restarts and a worker crash. Costs nothing: the model is a
// local fake. Needs the stack from `npm run up` and a build from `npm run build`.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const compose = (...args) => execFileSync("docker", ["compose", ...args], { encoding: "utf8" });

async function waitFor(what, check, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const value = await check().catch(() => undefined);
    if (value) return value;
  }
  throw new Error(`timed out waiting for ${what}`);
}

// A throwaway database and Redis index, so that real incidents are left alone.
const name = `oncall_test_${process.pid}`;
const DATABASE_URL = `postgres://oncall:oncall@127.0.0.1:4120/${name}`;
const API = "http://127.0.0.1:4199";

async function admin(sql) {
  const client = new pg.Client({
    connectionString: "postgres://oncall:oncall@127.0.0.1:4120/oncall",
  });
  await client.connect();
  await client.query(sql).finally(() => client.end());
}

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

const children = new Set();
let output = "";
function start(file, env) {
  const child = spawn("node", [`apps/server/dist/${file}.js`], {
    env: {
      PATH: process.env.PATH,
      DATABASE_URL,
      REDIS_URL: "redis://127.0.0.1:4121/1",
      INVESTIGATE_DELAY_MS: "0",
      ...env,
    },
  });
  for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (output += d));
  children.add(child);
  return child;
}
const stop = async (child, signal = "SIGTERM") => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise((resolve) => child.once("exit", resolve));
  child.kill(signal);
  await gone;
};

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
  await admin(`CREATE DATABASE ${name}`);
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

  await send("resolved");
  assert.equal((await get("/incidents/1")).status, "resolved");
  console.log("PASS the incident closes when its alert resolves");
} catch (error) {
  console.error(output.slice(-3000));
  throw error;
} finally {
  for (const child of children) await stop(child, "SIGKILL");
  fake.closeAllConnections();
  fake.close();
  await rm(scratch, { recursive: true, force: true });
  await admin(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch((e) =>
    console.error(e.message),
  );
}
