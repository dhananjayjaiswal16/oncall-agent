import { PGlite } from "@electric-sql/pglite";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IncidentsModule } from "../src/incidents/incidents.module.js";
import { ChangeFeed } from "../src/live/change-feed.js";
import { alert, resolved } from "./support/alerts.js";
import { openEvents } from "./support/events.js";
import { listenTo, testDatabase } from "./support/database.js";

const memory = new PGlite();
const db = testDatabase(memory);
const feed = new ChangeFeed(listenTo(memory), () => undefined);
const queued: number[] = [];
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
    IncidentsModule.register({ db, queue, feed, onError: () => undefined }),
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
