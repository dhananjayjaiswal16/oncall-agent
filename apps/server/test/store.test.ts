import { PGlite } from "@electric-sql/pglite";
import { AgentGaveUp, RequestRejected } from "@oncall/agent/errors";
import type { Model, Part } from "@oncall/agent/model";
import type { Tool } from "@oncall/agent/tools";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter, type NestFastifyApplication } from "@nestjs/platform-fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { AppModule } from "../src/app.js";
import type { Db } from "../src/db.js";
import { processIncident } from "../src/process.js";
import { Store } from "../src/store.js";
import { parseWebhook, type IncomingAlert } from "../src/webhook.js";

const memory = new PGlite();
const db = memory as unknown as Db;
const store = new Store(db);

beforeAll(() => store.migrate(), 30_000);
beforeEach(() => db.query("TRUNCATE incident, alert, step RESTART IDENTITY CASCADE"));
afterAll(() => memory.close());

const alert = (fingerprint: string, extra: Partial<IncomingAlert> = {}): IncomingAlert => ({
  fingerprint,
  status: "firing",
  startsAt: "2027-01-01T10:00:00.000Z",
  endsAt: null,
  labels: { alertname: "HighErrorRate", service: "orders" },
  annotations: {},
  ...extra,
});
const resolved = (fingerprint: string) =>
  alert(fingerprint, { status: "resolved", endsAt: "2027-01-01T10:05:00.000Z" });

const age = (minutes: number) =>
  db.query("UPDATE incident SET opened_at = now() - make_interval(mins => $1)", [minutes]);

const report = {
  cause: "c",
  category: "bad_deploy",
  service: "orders",
  action: "rollback",
  evidence: [{ call: "c1", finding: "f" }],
  confidence: "high",
  suggestedAction: "s",
};
const logs: Tool = { name: "logs", description: "", run: async () => ["a line\u0000"] };

function fakeModel(...turns: (Part | Error)[]): Model {
  return {
    async generate() {
      const next = turns.shift();
      if (!next) throw new Error("no more replies");
      if (next instanceof Error) throw next;
      return { content: { role: "model", parts: [next] }, tokens: 5 };
    },
  };
}
const calls = (name: string, args: object = {}): Part => ({
  functionCall: { name, args: args as Record<string, unknown> },
});
const run = (model: Model, id = 1) =>
  processIncident({ store, model, tools: [logs], maxAttempts: 3 }, id);

describe("ingest", () => {
  it("opens one incident however often an alert repeats", async () => {
    expect(await store.ingest([alert("a")])).toEqual([1]);
    expect(await store.ingest([alert("a")])).toEqual([]);
    expect((await store.get(1))!.alerts).toHaveLength(1);
  });

  it("joins related alerts into the active incident", async () => {
    await store.ingest([alert("a")]);
    expect(await store.ingest([alert("b")])).toEqual([]);
    expect((await store.get(1))!.alerts).toHaveLength(2);
  });

  it("opens a new incident once the old one is resolved or old", async () => {
    await store.ingest([alert("a")]);
    await store.ingest([resolved("a")]);
    expect(await store.ingest([alert("b")])).toEqual([2]);
    await age(20);
    expect(await store.ingest([alert("c")])).toEqual([3]);
  });

  it("does not reopen on a late firing notification, or open on an unknown resolved one", async () => {
    await store.ingest([alert("a")]);
    await store.ingest([resolved("a")]);
    await store.ingest([alert("a")]);
    await store.ingest([resolved("never-seen")]);
    expect(await store.list()).toHaveLength(1);
    expect((await store.get(1))!.resolvedAt).not.toBeNull();
  });
});

describe("alerts that come and go", () => {
  const again = (fingerprint: string) =>
    alert(fingerprint, { startsAt: "2027-01-01T11:00:00.000Z" });
  const never = () => fakeModel(new Error("must not be called"));

  it("returns a flapping alert to its incident without a second investigation", async () => {
    await store.ingest([alert("a")]);
    await run(fakeModel(calls("logs"), calls("submit_report", report)));
    await store.ingest([resolved("a")]);
    expect(await store.ingest([again("a")])).toEqual([]);
    expect((await store.get(1))!.status).toBe("reported");
  });

  it("reopens an incident that was dismissed unread", async () => {
    await store.ingest([alert("a")]);
    await store.ingest([resolved("a")]);
    await run(never());
    expect(await store.ingest([again("a")])).toEqual([1]);
    expect((await store.get(1))!.status).toBe("open");
  });

  it("adds related alerts to a failed incident instead of trying again", async () => {
    await store.ingest([alert("a")]);
    await run(fakeModel(new AgentGaveUp("gave up")));
    expect(await store.ingest([alert("b")])).toEqual([]);
  });

  it("closes the old copy when an alert restarts without having resolved", async () => {
    await store.ingest([alert("a")]);
    await age(40);
    expect(await store.ingest([again("a")])).toEqual([]);
    await store.ingest([
      alert("a", { ...again("a"), status: "resolved", endsAt: "2027-01-01T11:05:00.000Z" }),
    ]);
    expect((await store.get(1))!.resolvedAt).not.toBeNull();
    await store.ingest([alert("a")]);
    expect(await store.list()).toHaveLength(1);
  });
});

describe("awkward text", () => {
  const odd = "a\u0000b \\u0000 \ud83d";

  it("is stored from alerts, steps and reports", async () => {
    const parsed = parseWebhook({
      alerts: [
        {
          fingerprint: "a",
          status: "firing",
          startsAt: "2027-01-01T10:00:00Z",
          labels: { [odd]: "x".repeat(499) + "\u{1F600}" },
        },
      ],
    });
    await store.ingest(parsed);
    await run(
      fakeModel(calls("logs", { q: odd }), calls("submit_report", { ...report, cause: odd })),
    );
    expect((await store.get(1))!.status).toBe("reported");
  });
});

describe("processIncident", () => {
  beforeEach(() => store.ingest([alert("a")]));

  it("saves the steps and the report", async () => {
    await run(fakeModel(calls("logs"), calls("submit_report", report)));
    const incident = (await store.get(1))!;
    expect(incident).toMatchObject({ status: "reported", modelCalls: 2, tokens: 10 });
    expect(incident.report?.action).toBe("rollback");
    expect(incident.steps).toMatchObject([{ call: "c1", tool: "logs", failed: false }]);
    await store.ingest([resolved("a")]);
    expect((await store.get(1))!.status).toBe("resolved");
  });

  it("does not investigate twice", async () => {
    await run(fakeModel(calls("logs"), calls("submit_report", report)));
    await run(fakeModel(new Error("must not be called")));
    expect((await store.get(1))!.status).toBe("reported");
  });

  it("starts again after an interrupted attempt, replacing its steps", async () => {
    await expect(run(fakeModel(calls("logs"), new Error("network")))).rejects.toThrow("network");
    expect((await store.get(1))!).toMatchObject({ status: "investigating", attempts: 1 });
    await run(fakeModel(calls("logs"), calls("submit_report", report)));
    const incident = (await store.get(1))!;
    expect(incident).toMatchObject({ status: "reported", attempts: 2 });
    expect(incident.steps).toHaveLength(1);
  });

  it("ignores writes from an attempt that has been replaced", async () => {
    await store.claim(1, 3);
    await store.claim(1, 3);
    await store.fail(1, 1, "late");
    await store.addStep(1, 1, { call: "c9", tool: "t", args: {}, failed: false, output: "" });
    expect((await store.get(1))!).toMatchObject({ status: "investigating", steps: [] });
  });

  it("fails at once when the agent gives up, and after three other errors", async () => {
    await run(fakeModel(new AgentGaveUp("gave up")));
    expect((await store.get(1))!).toMatchObject({ status: "failed", failure: "gave up" });

    await age(20);
    await store.ingest([alert("b")]);
    for (let i = 0; i < 2; i++) await expect(run(fakeModel(new Error("x")), 2)).rejects.toThrow();
    await run(fakeModel(new Error("x")), 2);
    expect((await store.get(2))!).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("does not retry a request the provider rejects", async () => {
    await run(fakeModel(new RequestRejected("bad key")));
    expect((await store.get(1))!).toMatchObject({ status: "failed", attempts: 1 });
  });

  it("keeps a finished report through a passing database error", async () => {
    let failures = 2;
    const flaky = new Store(db);
    flaky.complete = async (...args) => {
      if (failures-- > 0) throw new Error("connection reset");
      return store.complete(...args);
    };
    const model = fakeModel(calls("logs"), calls("submit_report", report));
    await processIncident(
      { store: flaky, model, tools: [logs], maxAttempts: 3, saveRetryMs: 1 },
      1,
    );
    expect((await store.get(1))!.status).toBe("reported");
  });

  it("spends no requests on an incident that is over or too old", async () => {
    await store.ingest([resolved("a")]);
    await run(fakeModel(new Error("must not be called")));
    expect((await store.get(1))!.status).toBe("dismissed");

    await store.ingest([alert("b")]);
    await age(45);
    await run(fakeModel(new Error("must not be called")), 2);
    expect((await store.get(2))!.status).toBe("dismissed");
  });
});

describe("parseWebhook", () => {
  const body = {
    alerts: [{ fingerprint: "ab12", status: "firing", startsAt: "2027-01-01T10:00:00Z" }],
  };

  it("reads an Alertmanager body", () => {
    expect(parseWebhook(body)[0]).toMatchObject({ fingerprint: "ab12", endsAt: null, labels: {} });
  });

  it("limits sizes and rejects nonsense", () => {
    const long = { alerts: [{ ...body.alerts[0], labels: { a: "x".repeat(9000) } }] };
    expect(parseWebhook(long)[0]!.labels.a).toHaveLength(500);
    for (const bad of [null, {}, { alerts: [] }, { alerts: [null] }, { alerts: [{}] }]) {
      expect(() => parseWebhook(bad)).toThrow();
    }
  });
});

describe("the API", () => {
  let app: NestFastifyApplication;
  const queued: number[] = [];
  let queueDown = false;

  beforeAll(async () => {
    app = await NestFactory.create<NestFastifyApplication>(
      AppModule.register({
        store,
        enqueue: async (id) => {
          if (queueDown) throw new Error("down");
          queued.push(id);
        },
        onError: () => undefined,
      }),
      new FastifyAdapter(),
      { logger: false },
    );
    await app.init();
    await app.getHttpAdapter().getInstance().ready();
  });
  afterAll(() => app.close());

  const post = (payload: unknown) =>
    app.inject({
      method: "POST",
      url: "/webhooks/alertmanager",
      payload: payload as object,
    });
  const body = { alerts: [alert("a")] };

  it("accepts a webhook, queues the incident and shows it", async () => {
    const response = await post(body);
    expect(response.statusCode).toBe(202);
    expect(queued).toEqual([1]);
    const shown = await app.inject({ url: "/incidents/1" });
    expect(shown.json()).toMatchObject({ status: "open", title: "HighErrorRate on orders" });
    expect((await app.inject({ url: "/incidents" })).json()).toHaveLength(1);
  });

  it("keeps the incident when the queue is down", async () => {
    queueDown = true;
    expect((await post(body)).statusCode).toBe(202);
    expect(await store.list()).toHaveLength(1);
    queueDown = false;
  });

  it("rejects bad input", async () => {
    expect((await post({ alerts: "no" })).statusCode).toBe(400);
    expect((await app.inject({ url: "/incidents/99999999999" })).statusCode).toBe(404);
    expect((await app.inject({ url: "/incidents/1;drop" })).statusCode).toBe(404);
  });
});
