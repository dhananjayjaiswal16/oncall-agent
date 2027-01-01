import { PGlite } from "@electric-sql/pglite";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiModule } from "../src/api.module.js";
import { Sessions } from "../src/auth/sessions.js";
import { ConnectStore } from "../src/connect/connect-store.js";
import { ConnectService } from "../src/connect/connect.service.js";
import { fromContainer } from "../src/connect/settings.js";
import { AlertIntake } from "../src/incidents/alert-intake.js";
import { ChangeFeed } from "../src/live/change-feed.js";
import { alert } from "./support/alerts.js";
import { listenTo, testDatabase } from "./support/database.js";

const memory = new PGlite();
const db = testDatabase(memory);
const feed = new ChangeFeed(listenTo(memory), () => undefined);
const store = new ConnectStore(db);
const queue = { enqueue: async () => undefined };
const PASSWORD = "a-password-of-my-own";

async function start() {
  const sessions = new Sessions(undefined);
  const connect = new ConnectService(
    store,
    sessions,
    new AlertIntake(db),
    queue,
    { dockerUrl: undefined, inContainer: false, hasEnvKey: false },
    () => undefined,
  );
  await connect.restorePassword();
  const app = await NestFactory.create<NestFastifyApplication>(
    ApiModule.register({
      db,
      queue,
      actionQueue: queue,
      feed,
      sessions,
      connect,
      onError: () => undefined,
    }),
    new FastifyAdapter({ forceCloseConnections: true }),
    { logger: false },
  );
  await app.listen(0, "127.0.0.1");
  return app;
}

let app: NestFastifyApplication;
let token = "";

const send = (method: "GET" | "POST" | "PUT" | "DELETE", url: string, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { authorization: `Bearer ${token}` },
    ...(payload ? { payload } : {}),
  });

beforeAll(async () => {
  await feed.start();
});
beforeEach(async () => {
  await db.query("TRUNCATE log_upload");
  await db.query("UPDATE connection SET password_hash = NULL, gemini_key = NULL, settings = '{}'");
  app = await start();
  const chosen = await send("POST", "/connect/password", { password: PASSWORD });
  token = chosen.json<{ token: string }>().token;
  return () => app.close();
});
afterAll(() => feed.close());

const setUp = async () => {
  await send("PUT", "/connect/settings", { source: "upload", geminiKey: "test-key-123456" });
  await send("POST", "/connect/uploads", { name: "api.log", content: "ERROR password=hunter2" });
};

describe("connecting an application", () => {
  it("lets the password be chosen once, and remembers it after a restart", async () => {
    expect(token).not.toBe("");
    const again = await send("POST", "/connect/password", { password: "somebody-elses-password" });
    expect(again.statusCode).toBe(409);

    const restarted = await start();
    const signIn = (password: string) =>
      restarted.inject({ method: "POST", url: "/session", payload: { password } });
    expect((await signIn(PASSWORD)).statusCode).toBe(200);
    expect((await signIn("somebody-elses-password")).statusCode).toBe(401);
    await restarted.close();
  });

  it("shows settings only to the operator, and never the key", async () => {
    await setUp();
    const details = await send("GET", "/connect/details");
    expect(details.json()).toMatchObject({ keyHint: "…3456", containers: null });
    expect(details.body).not.toContain("test-key-123456");
    token = "nobody";
    for (const url of ["/connect/details"]) expect((await send("GET", url)).statusCode).toBe(401);
    expect((await send("PUT", "/connect/settings", {})).statusCode).toBe(401);
    expect((await send("GET", "/connect")).json()).toEqual({ hasPassword: true, hasKey: true });
  });

  it("stores uploads with secrets hidden", async () => {
    await setUp();
    expect(await store.files()).toEqual([{ name: "api.log", content: "ERROR password=[hidden]" }]);
    expect((await send("DELETE", "/connect/uploads/api.log")).statusCode).toBe(204);
    expect(await store.files()).toEqual([]);
  });

  it("says what is missing before it investigates", async () => {
    const refusal = async () => {
      const answer = await send("POST", "/connect/investigations", { problem: "checkout fails" });
      return answer.json<{ message: string }>().message;
    };
    expect(await refusal()).toContain("key");
    await send("PUT", "/connect/settings", { source: "upload", geminiKey: "test-key-123456" });
    expect(await refusal()).toContain("no logs or metrics");
  });

  it("opens an incident of its own for a reported problem", async () => {
    await new AlertIntake(db).ingest([alert("demo")]);
    await setUp();
    const started = await send("POST", "/connect/investigations", {
      problem: "checkout fails\nsince noon",
    });
    expect(started.json()).toEqual({ id: 2 });
    expect((await send("GET", "/incidents/2")).json()).toMatchObject({
      source: "app",
      title: "checkout fails",
    });
  });

  it("keeps alerts of the application apart from those of the demo shop", async () => {
    await send("POST", "/webhooks/alertmanager", { alerts: [alert("demo")] });
    await send("POST", "/webhooks/app", { alerts: [alert("mine")] });
    const listed = (await send("GET", "/incidents")).json<{ source: string }[]>();
    expect(listed.map((incident) => incident.source)).toEqual(["app", "demo"]);
  });

  it("reaches the computer's own addresses from inside a container", () => {
    expect(fromContainer("http://localhost:9090", true)).toBe("http://host.docker.internal:9090");
    expect(fromContainer("http://localhost:9090", false)).toBe("http://localhost:9090");
    expect(fromContainer("http://prometheus.lan:9090", true)).toBe("http://prometheus.lan:9090");
  });
});
