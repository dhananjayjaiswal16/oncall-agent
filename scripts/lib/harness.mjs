// What the end-to-end checks share: a throwaway database and processes to run against it.
import { spawn } from "node:child_process";
import pg from "pg";

export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function waitFor(what, check, ms = 60_000) {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) {
    const value = await check().catch(() => undefined);
    if (value) return value;
  }
  throw new Error(`timed out waiting for ${what}`);
}

const STORE = "postgres://oncall:oncall@127.0.0.1:4120";

export async function query(database, sql, values) {
  const client = new pg.Client({ connectionString: `${STORE}/${database}` });
  await client.connect();
  return client.query(sql, values).finally(() => client.end());
}

/** A database of its own, so that real incidents are left alone. */
export async function scratchDatabase() {
  const name = `oncall_test_${process.pid}`;
  await query("oncall", `CREATE DATABASE ${name}`);
  return {
    name,
    url: `${STORE}/${name}`,
    drop: () =>
      query("oncall", `DROP DATABASE IF EXISTS ${name} WITH (FORCE)`).catch((e) =>
        console.error(e.message),
      ),
  };
}

export function processes(baseEnv) {
  const children = new Set();
  let output = "";

  const stop = async (child, signal = "SIGTERM") => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const gone = new Promise((resolve) => child.once("exit", resolve));
    child.kill(signal);
    await gone;
  };

  return {
    start(args, env, cwd) {
      const child = spawn("node", args, {
        env: { PATH: process.env.PATH, ...baseEnv, ...env },
        cwd,
      });
      for (const stream of [child.stdout, child.stderr]) stream.on("data", (d) => (output += d));
      children.add(child);
      return child;
    },
    stop,
    stopAll: async () => {
      for (const child of children) await stop(child, "SIGKILL");
    },
    tail: () => output.slice(-3000),
  };
}
