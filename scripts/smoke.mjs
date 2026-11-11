// Turns on each fault and checks that its alert reaches the webhook and that logs reach Loki.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const cases = [
  { fault: "bad-deploy", port: 4101, alert: "HighErrorRate", log: "bulk discount" },
  { fault: "db-pool-exhausted", port: 4101, alert: "DatabasePoolSaturated", log: "report job" },
  { fault: "dependency-timeout", port: 4102, alert: "HighLatency", log: "warehouse provider" },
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

for (const { fault, port, alert, log } of cases) {
  await waitFor("earlier alerts to clear", async () => (await firingAlerts()) === 0, 180_000);
  const url = `http://127.0.0.1:${port}/admin/faults/${fault}`;
  const since = Date.now() - 1000;
  try {
    const enabled = await fetch(url, { method: "POST" });
    if (!enabled.ok) throw new Error(`could not enable ${fault}: ${enabled.status}`);
    await waitFor(`${alert} for ${fault}`, () => seenAlert(alert, since));
    await waitFor(`logs for ${fault}`, () => seenLog(log), 30_000);
    console.log(`PASS ${fault}: ${alert} delivered, logs in Loki`);
  } finally {
    await fetch(url, { method: "DELETE" });
  }
}
