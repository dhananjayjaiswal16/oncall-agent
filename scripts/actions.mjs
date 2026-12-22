// Milestone 6 end to end, against the running shop: an unapproved action is refused, and an
// approved rollback fixes the demo. No model is involved: the report is written directly.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { resolve } from "node:path";
import { processes, query, scratchDatabase, waitFor } from "./lib/harness.mjs";

const API = "http://127.0.0.1:4199";
const WEB = "http://127.0.0.1:4198";
const ORDERS = "http://127.0.0.1:4101";
const PASSWORD = randomBytes(18).toString("base64url");
const TOKEN = process.env.ACTION_TOKEN ?? "local-demo-action-token";

const run = processes({
  REDIS_URL: "redis://127.0.0.1:4121/2",
  INVESTIGATE_DELAY_MS: "0",
  NEXT_TELEMETRY_DISABLED: "1",
});

const json = async (url, init) => (await fetch(url, init)).json();
const checkout = async () =>
  (
    await fetch("http://127.0.0.1:4100/checkout", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sku: "SKU-1", quantity: 2 }),
    })
  ).status;
const activeFaults = async () => (await json(`${ORDERS}/admin/faults`)).active;
const breakShop = (fault) => fetch(`${ORDERS}/admin/faults/${fault}`, { method: "POST" });
const repair = async () => {
  for (const fault of ["bad-deploy", "db-pool-exhausted"]) {
    await fetch(`${ORDERS}/admin/faults/${fault}`, { method: "DELETE" });
  }
};
const errorAlertFiring = async () => {
  const { data } = await json("http://127.0.0.1:4191/api/v1/alerts");
  return data.alerts.some(
    (a) => a.labels.alertname === "HighErrorRate" && a.labels.service === "orders",
  );
};

let cookie = "";
const send = (path, body, { origin = WEB } = {}) =>
  fetch(`${WEB}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json", origin, cookie },
    body: JSON.stringify(body),
  });

let database;
/** Stands in for the agent's investigation. */
const report = (action, attempt) =>
  query(
    database.name,
    "UPDATE incident SET status = 'reported', attempts = $2, report = $1 WHERE id = 1",
    [
      JSON.stringify({
        cause: "a test cause",
        category: "bad_deploy",
        service: "orders",
        action,
        evidence: [],
        confidence: "high",
        suggestedAction: action,
      }),
      attempt,
    ],
  );
const actions = async () => (await json(`${API}/incidents/1`)).actions;
const finished = (count) =>
  waitFor(
    "the action to finish",
    async () => {
      const all = await actions();
      return all.length === count && all.at(-1).finishedAt && all.at(-1);
      // Longer than the runner waits for a restart, so that its reason is recorded first.
    },
    90_000,
  );

try {
  database = await scratchDatabase();
  run.start(["apps/server/dist/api.js"], {
    DATABASE_URL: database.url,
    PORT: "4199",
    OPERATOR_PASSWORD: PASSWORD,
  });
  run.start(["apps/server/dist/runner.js"], {
    DATABASE_URL: database.url,
    ACTION_TOKEN: TOKEN,
    GATEWAY_URL: "http://127.0.0.1:4100",
    ORDERS_URL: ORDERS,
    INVENTORY_URL: "http://127.0.0.1:4102",
  });
  run.start(
    [
      resolve("node_modules/next/dist/bin/next"),
      "start",
      "-H",
      "127.0.0.1",
      "-p",
      new URL(WEB).port,
    ],
    { API_URL: API },
    "apps/web",
  );
  await waitFor("the API", () => json(`${API}/health`).then((h) => h.ok));
  await waitFor("the web app", () => fetch(WEB).then((r) => r.ok));

  await breakShop("bad-deploy");
  assert.equal(await checkout(), 500);
  await waitFor("the error rate alert", errorAlertFiring, 120_000);
  await fetch(`${API}/webhooks/alertmanager`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      alerts: [
        {
          fingerprint: "test1",
          status: "firing",
          startsAt: new Date().toISOString(),
          labels: { alertname: "HighErrorRate", service: "orders" },
        },
      ],
    }),
  });
  await report("rollback", 1);

  const rollback = { kind: "rollback", service: "orders", attempt: 1 };
  assert.equal((await send("/api/incidents/1/actions", rollback)).status, 401);
  assert.equal((await send("/api/session", { password: "a-wrong-password" })).status, 401);
  const direct = await fetch(`${ORDERS}/admin/actions/rollback`, { method: "POST" });
  assert.equal(direct.status, 401);
  assert.deepEqual(await actions(), []);
  assert.deepEqual(await activeFaults(), ["bad-deploy"]);
  console.log("PASS an unapproved rollback is refused, by the API and by the service");

  const signedIn = await send("/api/session", { password: PASSWORD });
  assert.equal(signedIn.status, 204);
  const setCookie = signedIn.headers.get("set-cookie");
  assert.match(setCookie, /HttpOnly/i);
  assert.match(setCookie, /SameSite=strict/i);
  cookie = setCookie.split(";")[0];
  const foreign = await send("/api/incidents/1/actions", rollback, { origin: "http://evil.test" });
  assert.equal(foreign.status, 403);
  const other = await send("/api/incidents/1/actions", { ...rollback, kind: "restart" });
  assert.equal(other.status, 409);
  console.log("PASS only what the report proposes can be approved, and only from the web app");

  assert.equal((await send("/api/incidents/1/actions", rollback)).status, 202);
  assert.equal((await finished(1)).status, "succeeded");
  assert.equal(await checkout(), 201);
  assert.deepEqual(await activeFaults(), []);
  assert.equal((await send("/api/incidents/1/actions", rollback)).status, 409);
  await waitFor("the alert to clear", async () => !(await errorAlertFiring()), 120_000);
  console.log("PASS an approved rollback fixes the shop, once, and the alert clears");

  await breakShop("bad-deploy");
  await breakShop("db-pool-exhausted");
  await report("restart", 2);
  const restart = { kind: "restart", service: "orders", attempt: 2 };
  assert.equal((await send("/api/incidents/1/actions", restart)).status, 202);
  assert.equal((await finished(2)).status, "succeeded");
  assert.deepEqual(await activeFaults(), ["bad-deploy"]);
  console.log("PASS a restart frees what the process held, and leaves the bad release in place");

  const rating = await send("/api/incidents/1/rating", { attempt: 2, rating: "correct" });
  assert.equal(rating.status, 204);
  assert.equal((await json(`${API}/incidents/1`)).rating, "correct");
  console.log("PASS the operator can rate the report");
} catch (error) {
  console.error(run.tail());
  throw error;
} finally {
  await repair().catch(() => undefined);
  await run.stopAll();
  await database?.drop();
}
