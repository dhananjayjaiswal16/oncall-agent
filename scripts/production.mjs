// Runs the server's setup on this machine, under its own project name and ports, without the model
// worker. Removes everything it started.
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { waitFor } from "./lib/harness.mjs";

const work = resolve(`.data/production-${process.pid}`);
const SITE = "https://localhost:4443";
const password = "only-for-this-check";
const settings = {
  SITE_ADDRESS: "localhost",
  BIND_ADDRESS: "127.0.0.1",
  HTTP_PORT: "4180",
  HTTPS_PORT: "4443",
  STORE_DIR: join(work, "store"),
  GEMINI_API_KEY: "unused",
  OPERATOR_PASSWORD: password,
  ACTION_TOKEN: "check-action-token",
  SHOP_DB_PASSWORD: "shop1",
  STORE_PASSWORD: "store1",
  API_DB_PASSWORD: "api1",
  WORKER_DB_PASSWORD: "worker1",
  RUNNER_DB_PASSWORD: "runner1",
};

mkdirSync(work, { recursive: true });
const envFile = join(work, "env");
writeFileSync(
  envFile,
  Object.entries(settings)
    .map(([name, value]) => `${name}=${value}\n`)
    .join(""),
);

// Nothing from the shell or from .env gets through, least of all a real key.
const env = {
  PATH: process.env.PATH,
  HOME: process.env.HOME,
  COMPOSE_PROJECT_NAME: "oncall-agent-production-check",
  COMPOSE_FILE: "compose.yaml:compose.prod.yaml",
  COMPOSE_ENV_FILES: envFile,
  BACKUP_DIR: join(work, "backups"),
};
const run = (command, args) =>
  execFileSync(command, args, { env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
const compose = (...args) => run("docker", ["compose", ...args]);
const sql = (database, statement, user = "oncall", secret = settings.STORE_PASSWORD) =>
  compose(
    ...["exec", "-T", "-e", `PGPASSWORD=${secret}`, "store", "psql", "-h", "127.0.0.1"],
    ...["-U", user, "-d", database, "-tAc", statement],
  ).trim();

// Caddy signs localhost with its own certificate authority.
process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
const post = (path, body, headers = { origin: SITE }) =>
  fetch(`${SITE}${path}`, { method: "POST", headers, body });

function check(what, ok) {
  if (!ok) throw new Error(what);
  console.log(`PASS ${what}`);
}

try {
  compose("up", "-d", "--build", "--wait", "--scale", "worker=0");

  const published = compose("ps", "--format", "{{.Service}} {{.Ports}}")
    .split("\n")
    .filter((line) => line.includes("->"))
    .map((line) => line.split(" ")[0]);
  check("only the proxy is reachable from outside", published.join() === "caddy");

  const home = await waitFor("the page", async () => (await fetch(SITE)).text());
  check("the page is served over HTTPS", home.includes("Break the demo shop"));

  for (const path of ["/webhooks/alertmanager", "/api/incidents/webhooks/alertmanager"]) {
    check(`${path} is not reachable`, (await post(path, "{}")).status === 404);
  }
  check("connecting an app is switched off", (await fetch(`${SITE}/connect`)).status === 404);
  const chosen = JSON.stringify({ password: "a password of their own" });
  check(
    "so nobody can choose a password",
    (await post("/api/connect/password", chosen)).status === 404,
  );
  check(
    "another site cannot break the shop",
    (await post("/api/demo/bad-deploy", "", {})).status === 403,
  );
  check("a visitor can break the shop", (await post("/api/demo/bad-deploy")).status === 202);
  check("but not again straight away", (await post("/api/demo/bad-config")).status === 429);
  // Named after whichever service's alert arrives first: orders, or the gateway in front of it.
  await waitFor(
    "the incident",
    async () => (await (await fetch(SITE)).text()).includes("HighErrorRate on "),
    180_000,
  );
  check("the alert becomes an incident", true);

  const signedIn = await post("/api/session", JSON.stringify({ password }));
  const cookie = signedIn.headers.get("set-cookie") ?? "";
  check("the operator can sign in", signedIn.status === 204);
  check("with a cookie for HTTPS only", /HttpOnly/i.test(cookie) && /Secure/i.test(cookie));

  let refused = "";
  try {
    sql(
      "oncall",
      "INSERT INTO action (incident_id, attempt, kind, service, expires_at) VALUES (1, 1, 'restart', 'orders', now())",
      "oncall_worker",
      settings.WORKER_DB_PASSWORD,
    );
  } catch (error) {
    refused = String(error.stderr);
  }
  check("the worker cannot write an approval", refused.includes("permission denied"));

  const file = run("deploy/backup.sh", []).trim();
  sql("oncall", "CREATE DATABASE restored");
  run("deploy/restore.sh", [file, "restored"]);
  const count = "SELECT count(*) FROM incident";
  check("a backup can be restored", sql("restored", count) === sql("oncall", count));

  const runs = "SELECT count(*) FROM demo_run";
  sql("oncall", "CREATE TABLE added_later (); DELETE FROM demo_run");
  run("deploy/restore.sh", [file]);
  const extra = sql("oncall", "SELECT to_regclass('added_later') IS NOT NULL");
  check(
    "restoring over the live database replaces it",
    sql("oncall", runs) === "1" && extra === "f",
  );
  await waitFor("the API again", async () => (await fetch(`${SITE}/api/incidents/1/events`)).ok);
  const readable = sql("oncall", count, "oncall_api", settings.API_DB_PASSWORD);
  check("and the roles can still read it", readable === sql("oncall", count));

  writeFileSync(join(work, "cut.sql.gz"), readFileSync(file).subarray(0, 200));
  let rejected = false;
  try {
    run("deploy/restore.sh", [join(work, "cut.sql.gz")]);
  } catch {
    rejected = true;
  }
  check(
    "a damaged backup is refused, and changes nothing",
    rejected && sql("oncall", runs) === "1",
  );

  run("deploy/nightly.sh", []);
  check("the nightly clean-up runs", true);
} catch (error) {
  console.error(`FAIL ${error.message}`);
  console.error(String(error.stderr ?? "").slice(-2000));
  // An annotation on the run, which can be read without the log.
  if (process.env.GITHUB_ACTIONS) {
    const detail = `${error.message}\n${String(error.stderr ?? "").slice(-1000)}`;
    console.log(`::error::${detail.replaceAll("%", "%25").replaceAll("\n", "%0A")}`);
  }
  console.error(compose("logs", "--tail", "30", "setup", "api", "web", "caddy"));
  process.exitCode = 1;
} finally {
  compose("down", "--volumes", "--timeout", "30");
  try {
    rmSync(work, { recursive: true, force: true });
  } catch {
    // On Linux the database's files belong to its container's user.
  }
}
