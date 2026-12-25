import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { ActionStore } from "../src/actions/action-store.js";
import { createRoles, type Role } from "../src/database/roles.js";
import { migrate } from "../src/database/migrations.js";
import { AlertIntake } from "../src/incidents/alert-intake.js";
import { Attempts } from "../src/incidents/attempts.js";
import { IncidentQueries } from "../src/incidents/incident-queries.js";
import { alert } from "./support/alerts.js";
import { testDatabase } from "./support/database.js";

const memory = new PGlite();
const db = testDatabase(memory);

const as = async <T>(role: Role, work: () => Promise<T>): Promise<T> => {
  await memory.exec(`SET ROLE ${role}`);
  try {
    return await work();
  } finally {
    await memory.exec("RESET ROLE");
  }
};

const report = { action: "rollback", service: "orders" };
const result = { report, modelCalls: 1, tokens: 1 } as never;
const step = { call: "c", tool: "t", args: {}, output: "o", failed: false };
const FORGED = `INSERT INTO action (incident_id, attempt, kind, service, expires_at)
  VALUES (1, 1, 'rollback', 'orders', now() + interval '1 hour')`;

describe("database roles", () => {
  it("let each process do its work, and only the API approve", async () => {
    const passwords = { oncall_api: "a'b", oncall_worker: "w", oncall_runner: "r" };
    await createRoles(db, passwords);
    await createRoles(db, passwords);

    await as("oncall_api", () => new AlertIntake(db).ingest([alert("a")]));

    await as("oncall_worker", async () => {
      await migrate(db);
      const attempts = new Attempts(db);
      expect(await attempts.claim(1, 3)).toMatchObject({ attempt: 1 });
      await attempts.addStep(1, 1, step);
      await attempts.complete(1, 1, result);
      expect((await new IncidentQueries(db).get(1))?.status).toBe("reported");
      await expect(db.query(FORGED)).rejects.toThrow("permission denied");
      await expect(db.query("UPDATE incident SET rating = 'correct'")).rejects.toThrow(
        "permission denied",
      );
    });

    await as("oncall_runner", () => expect(db.query(FORGED)).rejects.toThrow("permission denied"));
    const approved = await as("oncall_api", () =>
      new ActionStore(db).approve(1, { kind: "rollback", service: "orders", attempt: 1 }),
    );
    await as("oncall_runner", async () => {
      const store = new ActionStore(db);
      expect(await store.claim(approved!.id)).toMatchObject({ status: "running" });
      await store.finish(approved!.id, "succeeded", "done");
      expect(await store.sweep()).toEqual([]);
    });
  });
});
