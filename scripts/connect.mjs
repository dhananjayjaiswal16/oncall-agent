// Connecting an application, end to end, through the web page of the running stack: each of the
// three sources, with a fake model, so it costs nothing. Start the stack for it with:
//   GEMINI_API_KEY= GEMINI_BASE_URL=http://host.docker.internal:4197 MAX_INVESTIGATIONS_PER_HOUR=100 \
//     docker compose --profile containers up -d --build --wait
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { connect, createServer as createTcpServer } from "node:net";
import { query, waitFor } from "./lib/harness.mjs";

const WEB = "http://127.0.0.1:4130";
const SAMPLE = "oncall-agent-sample";
const SECRET = "hunter2";
const PROBLEM_LINE = "could not reach the payment provider";
const PASSWORD = "only-for-this-check";

const docker = (...args) =>
  execFileSync("docker", args, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });

const sent = [];
let searched = "";
const fake = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk) => (body += chunk));
  request.on("end", () => {
    sent.push(body);
    const { contents, tools } = JSON.parse(body);
    const search = tools[0].functionDeclarations.find((tool) => tool.name === "search_logs");
    const looked = contents.some((content) => content.parts.some((part) => part.functionResponse));
    const names = search?.parameters.properties.service.enum ?? [searched];
    searched = names.includes("orders") ? "orders" : names[0];
    const report = {
      cause: "a test cause",
      category: "slow_dependency",
      service: searched,
      action: "restart",
      evidence: [{ call: "c1", finding: "seen" }],
      confidence: "low",
      suggestedAction: "restart it",
    };
    const functionCall = looked
      ? { name: "submit_report", args: report }
      : { name: "search_logs", args: { service: searched } };
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ candidates: [{ content: { parts: [{ functionCall }] } }] }));
  });
});

// On Linux a container reaches what listens on every interface of the host, but not what listens
// on its loopback only, as the stack's Prometheus and Loki do. Docker Desktop reaches both.
const HOST = process.platform === "linux" ? "0.0.0.0" : "127.0.0.1";
const relay = (to) =>
  createTcpServer((socket) => {
    const upstream = connect(to, "127.0.0.1");
    socket.on("error", () => upstream.destroy());
    upstream.on("error", () => socket.destroy());
    socket.pipe(upstream).pipe(socket);
  });
const relays = [
  { server: relay(4191), port: 4196 },
  { server: relay(4110), port: 4195 },
];

let cookie = "";
async function send(method, path, body) {
  const response = await fetch(`${WEB}${path}`, {
    method,
    headers: { "content-type": "application/json", origin: WEB, cookie },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await response.text();
  cookie = response.headers.get("set-cookie")?.split(";")[0] ?? cookie;
  return { status: response.status, body: text.startsWith("{") ? JSON.parse(text) : text };
}

async function save(settings) {
  const saved = await send("PUT", "/api/connect/settings", {
    description: "A sample shop",
    geminiKey: "fake-key-for-this-check",
    ...settings,
  });
  assert.equal(saved.status, 204, JSON.stringify(saved.body));
}

async function investigate(service) {
  const started = await send("POST", "/api/connect/investigations", { problem: "checkout fails" });
  assert.equal(started.status, 202, JSON.stringify(started.body));
  const { id } = started.body;
  const incident = await waitFor(
    `the report of incident ${id}`,
    async () => {
      const response = await fetch(`http://127.0.0.1:4105/incidents/${id}`);
      const found = await response.json();
      if (found.status === "failed") throw new Error(found.failure);
      return found.status === "reported" && found;
    },
    90_000,
  );
  assert.equal(incident.source, "app");
  assert.equal(incident.proposal, null, "nothing may be done to a connected application");
  assert.equal(incident.report.service, service);
  return incident;
}

const { rows } = await query("oncall", "SELECT password_hash FROM connection");
if (rows[0].password_hash) {
  console.error("A password is already set here, and this check would erase your settings.");
  process.exit(1);
}

try {
  for (const { server, port } of [{ server: fake, port: 4197 }, ...relays]) {
    await new Promise((resolve) => server.listen(port, HOST, resolve));
  }
  assert.equal((await fetch(`${WEB}/connect`)).status, 200);
  assert.equal((await send("POST", "/api/connect/password", { password: PASSWORD })).status, 204);
  assert.ok(cookie.startsWith("operator="));
  console.log("PASS a password is chosen in the browser");

  await save({ source: "upload" });
  const content = `INFO served\nERROR ${PROBLEM_LINE} password=${SECRET}\n`;
  const added = await send("POST", "/api/connect/uploads", { name: "checkout.log", content });
  assert.equal(added.status, 204);
  let incident = await investigate("checkout.log");
  assert.ok(incident.steps[0].output.includes(PROBLEM_LINE));
  assert.ok(!JSON.stringify(incident).includes(SECRET) && !sent.join("").includes(SECRET));
  console.log("PASS an uploaded log is investigated, with its secrets hidden");

  // "localhost" as a user would type it, which the containers have to translate.
  await save({
    source: "monitoring",
    prometheusUrl: "http://localhost:4196",
    lokiUrl: "http://localhost:4195",
  });
  const found = await waitFor("logs in Loki", async () => {
    const tested = await send("POST", "/api/connect/test");
    return tested.body.services?.includes("orders") && tested.body;
  });
  assert.ok(found.metrics > 0);
  incident = await investigate("orders");
  assert.ok(incident.steps[0].output.includes("groups"));
  console.log("PASS Prometheus and Loki are read, and their services found");

  docker(
    ...["run", "-d", "--name", SAMPLE, "redis:8-alpine", "sh", "-c"],
    `echo 'ERROR ${PROBLEM_LINE} password=${SECRET}' >&2; sleep 600`,
  );
  await save({ source: "containers", containers: [SAMPLE] });
  incident = await investigate(SAMPLE);
  assert.ok(incident.steps[0].output.includes(PROBLEM_LINE), incident.steps[0].output);
  assert.ok(!incident.steps[0].output.includes(SECRET));
  console.log("PASS a running container's output is read");

  // What the proxy refuses: anything that would show a container's environment, or change it.
  const ask = (path, options = "") =>
    docker(
      ...["compose", "exec", "-T", "api", "sh", "-c"],
      `wget -S -q -O /dev/null ${options} http://docker-proxy:2375${path} 2>&1 || true`,
    );
  assert.match(ask("/containers/json"), / 200 /);
  assert.match(ask(`/containers/${SAMPLE}/json`), / 403 /);
  assert.match(ask(`/containers/${SAMPLE}/stop`, "--post-data=''"), / 40[35] /);
  console.log("PASS Docker can be listed and its logs read, and nothing else");
} finally {
  fake.closeAllConnections();
  fake.close();
  for (const { server } of relays) server.close();
  try {
    docker("rm", "-f", SAMPLE);
  } catch {
    // It was never started.
  }
  await query("oncall", "DELETE FROM incident WHERE source = 'app'");
  await query("oncall", "DELETE FROM log_upload");
  await query(
    "oncall",
    "UPDATE connection SET password_hash = NULL, gemini_key = NULL, settings = '{}'",
  );
  // The API remembers the password until it starts again.
  docker("compose", "restart", "api");
}
