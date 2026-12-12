// Turns on each fault and checks that its alert reaches the webhook and that logs reach Loki.
import { execSync } from "node:child_process";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const cases = [
  { fault: "bad-deploy", port: 4101, alert: "HighErrorRate", log: "bulk discount" },
  { fault: "db-pool-exhausted", port: 4101, alert: "DatabasePoolSaturated", log: "report job" },
  { fault: "dependency-timeout", port: 4102, alert: "HighLatency", log: "warehouse provider" },
  { fault: "slow-query", port: 4101, alert: "HighLatency", log: "slow database query" },
  { fault: "bad-config", port: 4101, alert: "HighErrorRate", log: "configuration reloaded" },
  { fault: "disk-full", port: 4101, alert: "HighErrorRate", log: "No space left" },
  { fault: "traffic-spike", port: 4104, alert: "HighTraffic" },
  // Last, because the process keeps its memory for a while after the fault is off.
  { fault: "memory-leak", port: 4102, alert: "HighMemory", log: "cache size" },
];

async function seenAlert(name, since) {
  const batches = await (await fetch("http://127.0.0.1:4103/alerts")).json();
  return batches
    .flatMap((batch) => batch.alerts)
    .some((a) => a.labels.alertname === name && Date.parse(a.startsAt) >= since);
}

async function seenLog(text) {
  const query = encodeURIComponent(`{job="shop"} |= "${text}"`);
  const response = await fetch(`http://127.0.0.1:4110/loki/api/v1/query_range?query=${query}`);
  return response.ok && (await response.json()).data.result.length > 0;
}

async function firingAlerts() {
  const response = await fetch("http://127.0.0.1:4191/api/v1/alerts");
  return (await response.json()).data.alerts.length;
}

async function waitFor(what, check, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(3000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

let current = "";

const incidents = async () => await (await fetch("http://127.0.0.1:4105/incidents")).json();

/** Shows up on the run's summary page when this fails in CI. */
process.on("uncaughtException", async (error) => {
  const alerts = await fetch("http://127.0.0.1:4191/api/v1/alerts")
    .then(async (r) => (await r.json()).data.alerts)
    .catch(() => []);
  const seen = alerts.map((x) => `${x.labels.alertname}/${x.labels.service}/${x.state}`).join(" ");
  console.log(`::error::${error.message} | firing now: ${seen || "nothing"}`);
  const text = (url) =>
    fetch(url)
      .then((r) => r.text())
      .catch((e) => e.message);
  const faults = await text("http://127.0.0.1:4101/admin/faults");
  const pool = (await text("http://127.0.0.1:4101/metrics"))
    .split("\n")
    .filter((line) => line.startsWith("db_pool"))
    .join(" ");
  const logs = execSync("docker compose exec -T orders tail -n 4 /var/log/shop/orders.log")
    .toString()
    .replaceAll("\n", " // ");
  console.log(`::error::current case: ${current} | faults ${faults} | ${pool} | ${logs}`);
  process.exit(1);
});

for (const { fault, port, alert, log } of cases) {
  current = fault;
  await waitFor("earlier alerts to clear", async () => (await firingAlerts()) === 0, 180_000);
  const url = `http://127.0.0.1:${port}/admin/faults/${fault}`;
  // Forget earlier notifications, or a repeat of the same alert would not be sent again.
  execSync("docker compose up -d --force-recreate --renew-anon-volumes alertmanager", {
    stdio: "ignore",
  });
  const since = Date.now() - 1000;
  try {
    const enabled = await fetch(url, { method: "POST" });
    if (!enabled.ok) throw new Error(`could not enable ${fault}: ${enabled.status}`);
    await waitFor(`${alert} for ${fault}`, () => seenAlert(alert, since));
    if (log) await waitFor(`logs for ${fault}`, () => seenLog(log), 30_000);
    console.log(`PASS ${fault}: ${alert} delivered${log ? ", logs in Loki" : ""}`);
  } finally {
    await fetch(url, { method: "DELETE" });
  }
}

// The same alerts also go to the incident API.
const recorded = await incidents();
if (!recorded.length) throw new Error("Alertmanager's alerts did not reach the incident API");
console.log(`PASS the incident API recorded ${recorded.length} incident(s) from Alertmanager`);
