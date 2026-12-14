import { PGlite } from "@electric-sql/pglite";
import { describe, expect, it } from "vitest";
import { migrate } from "../src/database/migrations.js";
import { IncidentQueries } from "../src/incidents/incident-queries.js";
import { asDb } from "./support/database.js";

describe("migrate", () => {
  it("upgrades a database with data in it without hiding any steps", async () => {
    const memory = new PGlite();
    const db = asDb(memory);
    await migrate(db, 1);
    await db.query("INSERT INTO incident (title, attempts) VALUES ('t', 3)");
    await db.query(
      "INSERT INTO step (incident_id, call, tool, args, output, failed) VALUES (1, 'c1', 't', '{}', '', false)",
    );
    await migrate(db);
    await migrate(db);
    expect((await new IncidentQueries(db).get(1))?.steps).toHaveLength(1);
    await memory.close();
  }, 30_000);
});
