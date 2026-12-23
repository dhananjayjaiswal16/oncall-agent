import { PGlite } from "@electric-sql/pglite";
import { afterAll, beforeAll, beforeEach } from "vitest";
import { CHANGE_CHANNEL, type Listen } from "../../src/live/change-feed.js";
import { migrate } from "../../src/database/migrations.js";
import type { Db, Queryable } from "../../src/database/postgres.js";

const queryable = (client: Pick<PGlite, "query">): Queryable => ({
  query: async <Row>(text: string, values?: unknown[]) => {
    const { rows } = await client.query<Row>(text, values);
    return { rows };
  },
});

export const asDb = (memory: PGlite): Db => ({
  ...queryable(memory),
  transaction: (work) => memory.transaction((tx) => work(queryable(tx))),
});

export const listenTo =
  (memory: PGlite): Listen =>
  async (onPayload) => {
    const unsubscribe = await memory.listen(CHANGE_CHANNEL, onPayload);
    return { close: () => unsubscribe() };
  };

/** An empty Postgres in memory for each test of the file that calls this. */
export function testDatabase(memory = new PGlite()): Db {
  const db = asDb(memory);
  beforeAll(() => migrate(db), 30_000);
  beforeEach(async () => {
    await db.query("TRUNCATE incident, alert, step, action, demo_run RESTART IDENTITY CASCADE");
  });
  afterAll(() => memory.close());
  return db;
}
