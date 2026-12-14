import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { IncidentsModule } from "../src/incidents/incidents.module.js";
import { alert } from "./support/alerts.js";
import { testDatabase } from "./support/database.js";

const db = testDatabase();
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
    IncidentsModule.register({ db, queue, onError: () => undefined }),
    new FastifyAdapter(),
    { logger: false },
  );
  await app.init();
  await app.getHttpAdapter().getInstance().ready();
});
afterAll(() => app.close());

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
