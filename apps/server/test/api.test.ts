import { PGlite } from "@electric-sql/pglite";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { ApiModule } from "../src/api.module.js";
import { Sessions } from "../src/auth/sessions.js";
import { ChangeFeed } from "../src/live/change-feed.js";
import { alert, resolved } from "./support/alerts.js";
import { openEvents } from "./support/events.js";
import { listenTo, testDatabase } from "./support/database.js";

const memory = new PGlite();
const db = testDatabase(memory);
const feed = new ChangeFeed(listenTo(memory), () => undefined);
const PASSWORD = "a-long-test-password";
const queued: number[] = [];
const approved: number[] = [];
let queueDown = false;
let app: NestFastifyApplication;

beforeAll(async () => {
  const queue = {
    enqueue: async (id: number) => {
      if (queueDown) throw new Error("down");
      queued.push(id);
    },
  };
  app = await NestFactory.create<NestFastifyApplication>(
    ApiModule.register({
      db,
      queue,
      actionQueue: { enqueue: async (id: number) => void approved.push(id) },
      feed,
      sessions: new Sessions(PASSWORD),
      onError: () => undefined,
    }),
    new FastifyAdapter({ forceCloseConnections: true }),
    { logger: false },
  );
  await app.listen(0, "127.0.0.1");
  await feed.start();
});
afterAll(async () => {
  await feed.close();
  await app.close();
});

const post = (payload: object) =>
  app.inject({ method: "POST", url: "/webhooks/alertmanager", payload });
const get = (url: string) => app.inject({ url });
const body = { alerts: [alert("a")] };

describe("the API", () => {
  it("accepts a webhook, queues the incident and shows it", async () => {
    expect((await post(body)).statusCode).toBe(202);
    expect(queued).toEqual([1]);
    const shown = await get("/incidents/1");
    expect(shown.json()).toMatchObject({ status: "open", title: "HighErrorRate on orders" });
    expect((await get("/incidents")).json()).toHaveLength(1);
    expect((await get("/health")).json()).toEqual({ ok: true });
  });

  it("keeps the incident when the queue is down", async () => {
    queueDown = true;
    expect((await post(body)).statusCode).toBe(202);
    expect((await get("/incidents")).json()).toHaveLength(1);
    queueDown = false;
  });

  it("rejects bad input", async () => {
    expect((await post({ alerts: "no" })).statusCode).toBe(400);
    expect((await get("/incidents/99999999999")).statusCode).toBe(404);
    expect((await get("/incidents/1;drop")).statusCode).toBe(404);
  });
});

describe("the demo controls", () => {
  it("are absent unless switched on", async () => {
    expect((await get("/demo")).json()).toEqual({ enabled: false });
    const started = await app.inject({ method: "POST", url: "/demo/faults/bad-deploy" });
    expect(started.statusCode).toBe(404);
  });
});

describe("approving and rating", () => {
  const report = { cause: "bad release", action: "rollback", service: "orders", evidence: [] };
  const seen = { kind: "rollback", service: "orders", attempt: 1 };

  async function reported() {
    await post(body);
    await db.query(
      "UPDATE incident SET status = 'reported', attempts = 1, report = $1 WHERE id = 1",
      [JSON.stringify(report)],
    );
  }
  const send = (url: string, payload: object, token?: string) =>
    app.inject({
      method: "POST",
      url,
      payload,
      headers: token ? { authorization: `Bearer ${token}` } : {},
    });
  const signIn = async () =>
    (await send("/session", { password: PASSWORD })).json<{ token: string }>().token;

  beforeEach(() => void approved.splice(0));

  it("refuses to act or rate for anyone who is not signed in", async () => {
    await reported();
    for (const token of [undefined, "9999999999999.forged"]) {
      expect((await send("/incidents/1/actions", seen, token)).statusCode).toBe(401);
      const rating = { attempt: 1, rating: "correct" };
      expect((await send("/incidents/1/rating", rating, token)).statusCode).toBe(401);
    }
    expect((await send("/session", { password: "guess" })).statusCode).toBe(401);
    expect(approved).toEqual([]);
    expect((await get("/incidents/1")).json()).toMatchObject({ actions: [], proposal: seen });
  });

  it("approves what the report proposes, once", async () => {
    await reported();
    const token = await signIn();
    for (const other of [{ kind: "restart" }, { service: "inventory" }, { attempt: 2 }]) {
      const refused = await send("/incidents/1/actions", { ...seen, ...other }, token);
      expect(refused.statusCode).toBe(409);
    }
    expect((await send("/incidents/1/actions", seen, token)).statusCode).toBe(202);
    expect((await send("/incidents/1/actions", seen, token)).statusCode).toBe(409);
    expect(approved).toEqual([1]);
    expect((await get("/incidents/1")).json()).toMatchObject({
      proposal: null,
      actions: [{ kind: "rollback", service: "orders", status: "approved" }],
    });
  });

  it("refuses once the alert has cleared", async () => {
    await reported();
    await post({ alerts: [resolved("a")] });
    expect((await send("/incidents/1/actions", seen, await signIn())).statusCode).toBe(409);
  });

  it("records a verdict on the report that was read", async () => {
    await reported();
    const token = await signIn();
    const rate = (attempt: number) =>
      send("/incidents/1/rating", { attempt, rating: "wrong" }, token);
    expect((await rate(2)).statusCode).toBe(409);
    expect((await rate(1)).statusCode).toBe(204);
    expect((await get("/incidents/1")).json()).toMatchObject({ rating: "wrong" });
  });
});

describe("the live view", () => {
  const url = async (path: string) => `${await app.getUrl()}${path}`;

  it("sends the incident at once, then again when it changes", async () => {
    await post(body);
    const events = await openEvents(await url("/incidents/1/events"));
    expect(await events.next()).toMatchObject({ status: "open", steps: [] });

    await post({ alerts: [resolved("a")] });
    expect(await events.next()).toMatchObject({
      status: "open",
      resolvedAt: expect.any(String) as string,
    });
    await events.close();
  });

  it("keeps the list up to date", async () => {
    const events = await openEvents(await url("/incidents/events"));
    expect(await events.next()).toEqual([]);
    await post(body);
    expect(await events.next()).toMatchObject([{ title: "HighErrorRate on orders" }]);
    await events.close();
  });

  it("has nothing to follow for an unknown incident", async () => {
    expect((await fetch(await url("/incidents/7/events"))).status).toBe(404);
  });
});
