// Switches on each fault and checks that its alert reaches the webhook and its logs reach Loki.
import { execSync } from "node:child_process";
import { FAULT_PORTS, FAULTS } from "../apps/demo-shop/dist/faults.js";

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const getJson = async (url) => (await fetch(url)).json();

const alerts = async () => (await getJson("http://127.0.0.1:4191/api/v1/alerts")).data.alerts;

async function seenAlert(name, since) {
  const batches = await getJson("http://127.0.0.1:4103/alerts");
  return batches
    .flatMap((batch) => batch.alerts)
    .some((a) => a.labels.alertname === name && Date.parse(a.startsAt) >= since);
}

async function seenLog(text) {
  const query = encodeURIComponent(`{job="shop"} |= "${text}"`);
  const response = await fetch(`http://127.0.0.1:4110/loki/api/v1/query_range?query=${query}`);
  return response.ok && (await response.json()).data.result.length > 0;
}

async function waitFor(what, check, timeoutMs = 120_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await check()) return;
    await sleep(3000);
  }
  throw new Error(`timed out waiting for ${what}`);
}

async function checkFault(fault, { service, alert, log }) {
  await waitFor("earlier alerts to clear", async () => (await alerts()).length === 0, 180_000);
  const url = `http://127.0.0.1:${FAULT_PORTS[service]}/admin/faults/${fault}`;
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

async function checkWeb({ id, title }) {
  const web = "http://127.0.0.1:4130";
  const page = await (await fetch(`${web}/incidents/${id}`)).text();
  if (!page.includes(title)) throw new Error("the web page does not show the incident");

  const abort = new AbortController();
  const live = await fetch(`${web}/api/incidents/${id}/events`, {
    signal: AbortSignal.any([abort.signal, AbortSignal.timeout(10_000)]),
  });
  let received = "";
  for await (const chunk of live.body.pipeThrough(new TextDecoderStream())) {
    received += chunk;
    if (received.includes("event: snapshot")) break;
  }
  abort.abort();

  const hidden = await fetch(`${web}/api/incidents/${id}`);
  if (hidden.status !== 404) throw new Error("the web app passes on more than the live views");
  const optimiser = await fetch(`${web}/_next/image?url=%2F&w=64&q=75`);
  if (optimiser.status !== 404) throw new Error("the image optimiser is reachable");
  console.log("PASS the web app shows the incident and streams it");
}

try {
  for (const [name, fault] of Object.entries(FAULTS)) {
    if (fault.alert) await checkFault(name, fault);
  }
  const recorded = await getJson("http://127.0.0.1:4105/incidents");
  if (!recorded.length) throw new Error("Alertmanager's alerts did not reach the incident API");
  console.log(`PASS the incident API recorded ${recorded.length} incident(s) from Alertmanager`);
  await checkWeb(recorded[0]);
} catch (error) {
  const firing = await alerts().catch(() => []);
  const seen = firing.map((a) => `${a.labels.alertname}/${a.labels.service}/${a.state}`).join(" ");
  // The ::error:: prefix puts this on the summary page of a CI run.
  console.log(`::error::${error.message} | firing now: ${seen || "nothing"}`);
  process.exitCode = 1;
}
