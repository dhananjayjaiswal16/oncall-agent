import { AgentGaveUp, RequestRejected } from "@oncall/agent/errors";
import type { Model, Part } from "@oncall/agent/model";
import { SHOP_PROFILE } from "@oncall/agent/profile";
import type { Tool } from "@oncall/agent/tools";
import { beforeEach, describe, expect, it } from "vitest";
import { AlertIntake } from "../src/incidents/alert-intake.js";
import { parseWebhook } from "../src/incidents/alertmanager.js";
import { Attempts } from "../src/incidents/attempts.js";
import { IncidentQueries } from "../src/incidents/incident-queries.js";
import { runInvestigation } from "../src/investigations/run-investigation.js";
import { age, again, alert, resolved } from "./support/alerts.js";
import { testDatabase } from "./support/database.js";

const db = testDatabase();
const intake = new AlertIntake(db);
const attempts = new Attempts(db);
const queries = new IncidentQueries(db);
const incident = async (id = 1) => (await queries.get(id))!;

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

const calls = (name: string, args: object = {}): Part => ({
  functionCall: { name, args: args as Record<string, unknown> },
});
const submit = calls("submit_report", report);

function fakeModel(...turns: (Part | Error)[]) {
  const model = {
    requests: 0,
    async generate() {
      model.requests++;
      const next = turns.shift();
      if (!next) throw new Error("no more replies");
      if (next instanceof Error) throw next;
      return { content: { role: "model" as const, parts: [next] }, tokens: 5 };
    },
  };
  return model;
}
const unused = () => fakeModel(new Error("must not be called"));

const run = (model: Model, id = 1, store: Attempts = attempts) =>
  runInvestigation(
    {
      attempts: store,
      prepare: async () => ({ model, tools: [logs], profile: SHOP_PROFILE }),
      maxTries: 3,
      saveRetryMs: 1,
    },
    id,
  );

/** Fails the first `times` calls of one method, as a database blip would. */
function flaky(method: "addStep" | "complete" | "fail", times: number): Attempts {
  const store = new Attempts(db);
  const real = store[method].bind(store) as (...args: unknown[]) => Promise<void>;
  let failures = times;
  Object.assign(store, {
    [method]: async (...args: unknown[]) => {
      if (failures-- > 0) throw new Error("connection reset");
      return real(...args);
    },
  });
  return store;
}

describe("runInvestigation", () => {
  beforeEach(() => intake.ingest([alert("a")]));

  it("saves the steps and the report", async () => {
    await run(fakeModel(calls("logs"), submit));
    const saved = await incident();
    expect(saved).toMatchObject({ status: "reported", modelCalls: 2, tokens: 10 });
    expect(saved.report?.action).toBe("rollback");
    expect(saved.steps).toMatchObject([{ call: "c1", tool: "logs", failed: false }]);
    await intake.ingest([resolved("a")]);
    expect((await incident()).status).toBe("resolved");
  });

  it("does not investigate twice, even when the alert flaps", async () => {
    await run(fakeModel(calls("logs"), submit));
    await run(unused());
    await intake.ingest([resolved("a")]);
    expect(await intake.ingest([again("a")])).toEqual([]);
    expect((await incident()).status).toBe("reported");
  });

  it("starts again after an interrupted attempt, showing only the new steps", async () => {
    await expect(run(fakeModel(calls("logs"), new Error("network")))).rejects.toThrow("network");
    expect(await incident()).toMatchObject({ status: "investigating", attempts: 1 });
    await run(fakeModel(calls("logs"), submit));
    const saved = await incident();
    expect(saved).toMatchObject({ status: "reported", attempts: 2 });
    expect(saved.steps).toHaveLength(1);
    const { rows } = await db.query("SELECT attempt FROM step ORDER BY id");
    expect(rows).toEqual([{ attempt: 1 }, { attempt: 2 }]);
  });

  it("stops spending requests once another worker has taken over", async () => {
    const model = fakeModel(calls("logs"), calls("logs"), calls("logs"), submit);
    const generate = model.generate.bind(model);
    model.generate = async () => {
      const reply = await generate();
      await attempts.claim(1, 3);
      return reply;
    };
    await run(model);
    expect(model.requests).toBe(1);
    expect((await incident()).status).toBe("investigating");
  });

  it("keeps a paid-for investigation through passing database errors", async () => {
    await run(fakeModel(calls("logs"), submit), 1, flaky("addStep", 2));
    expect((await incident()).steps).toHaveLength(1);

    await age(db, 20);
    await intake.ingest([alert("b")]);
    await run(fakeModel(calls("logs"), submit), 2, flaky("complete", 2));
    expect((await incident(2)).status).toBe("reported");
  });

  it("does not repeat an investigation because recording its failure hiccuped", async () => {
    const model = fakeModel(new AgentGaveUp("gave up"));
    await run(model, 1, flaky("fail", 2));
    expect(model.requests).toBe(1);
    expect((await incident()).status).toBe("failed");
  });

  it("fails at once on errors that would repeat", async () => {
    await run(fakeModel(new RequestRejected("bad key")));
    expect(await incident()).toMatchObject({ status: "failed", attempts: 1 });
    expect(await intake.ingest([alert("b")])).toEqual([]);

    await age(db, 20);
    await intake.ingest([alert("c")]);
    await run(fakeModel(new AgentGaveUp("gave up")), 2);
    expect(await incident(2)).toMatchObject({ status: "failed", failure: "gave up" });
  });

  it("gives up after three tries on other errors", async () => {
    for (let i = 0; i < 2; i++) await expect(run(fakeModel(new Error("x")))).rejects.toThrow();
    await run(fakeModel(new Error("x")));
    expect(await incident()).toMatchObject({ status: "failed", attempts: 3 });
  });

  it("spends no requests on an incident that is over or too old", async () => {
    await intake.ingest([resolved("a")]);
    await run(unused());
    expect((await incident()).status).toBe("dismissed");

    await intake.ingest([alert("b")]);
    await age(db, 45);
    await run(unused(), 2);
    expect((await incident(2)).status).toBe("dismissed");
  });
});

describe("awkward text", () => {
  const odd = "a\u0000b \\u0000 \ud83d";

  it("is stored from alerts, steps and reports", async () => {
    await intake.ingest(
      parseWebhook({
        alerts: [
          {
            fingerprint: "a",
            status: "firing",
            startsAt: "2027-01-01T10:00:00Z",
            labels: { [odd]: "x".repeat(499) + "\u{1F600}" },
          },
        ],
      }),
    );
    await run(
      fakeModel(calls("logs", { q: odd }), calls("submit_report", { ...report, cause: odd })),
    );
    expect((await incident()).status).toBe("reported");
  });
});
