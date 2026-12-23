import type { Db, Queryable } from "../database/postgres.js";
import { serialised } from "../database/transaction.js";

/**
 * A run's alert rejoins its incident for a while after clearing, so the next one waits that out too:
 * otherwise it would never be investigated.
 */
export const GAP_MINUTES = 30;
/** An investigation takes a handful of model requests, and the day's free ones are limited. */
export const RUNS_PER_DAY = 8;
/** Long enough to read the report, short enough that the shop is usually healthy. */
export const RUN_MINUTES = 10;

export interface Run {
  id: number;
  fault: string;
  clearsAt: Date;
}

export class DemoStore {
  constructor(private readonly db: Db) {}

  /** Takes the next turn, or returns null if it is not time yet. */
  start(fault: string): Promise<Run | null> {
    return serialised(this.db, async (tx) => {
      if (await this.availableAt(tx)) return null;
      const { rows } = await tx.query<Run>(
        `INSERT INTO demo_run (fault, clears_at)
         VALUES ($1, now() + make_interval(mins => $2))
         RETURNING id, fault, clears_at AS "clearsAt"`,
        [fault, RUN_MINUTES],
      );
      return rows[0]!;
    });
  }

  /** Gives the turn back: the fault was never switched on. */
  async cancel(id: number): Promise<void> {
    await this.db.query("DELETE FROM demo_run WHERE id = $1", [id]);
  }

  /** When the next turn can be taken, or null for now. */
  async availableAt(db: Queryable = this.db): Promise<Date | null> {
    const { rows } = await db.query<{ at: Date | null }>(
      `SELECT greatest(
         (SELECT max(started_at) FROM demo_run) + make_interval(mins => $1),
         (SELECT started_at FROM demo_run ORDER BY started_at DESC OFFSET $2 LIMIT 1)
           + interval '24 hours'
       ) AS at`,
      [GAP_MINUTES, RUNS_PER_DAY - 1],
    );
    const at = rows[0]!.at;
    return at && at.getTime() > Date.now() ? at : null;
  }

  async active(): Promise<Run | null> {
    const { rows } = await this.db.query<Run>(
      `SELECT id, fault, clears_at AS "clearsAt" FROM demo_run
       WHERE cleared_at IS NULL AND clears_at > now() ORDER BY id DESC LIMIT 1`,
    );
    return rows[0] ?? null;
  }

  async due(): Promise<Run[]> {
    const { rows } = await this.db.query<Run>(
      `SELECT id, fault, clears_at AS "clearsAt" FROM demo_run
       WHERE cleared_at IS NULL AND clears_at <= now() ORDER BY id`,
    );
    return rows;
  }

  async cleared(id: number): Promise<void> {
    await this.db.query("UPDATE demo_run SET cleared_at = now() WHERE id = $1", [id]);
  }
}
