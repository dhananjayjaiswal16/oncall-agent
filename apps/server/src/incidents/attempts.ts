import type { Result, Step } from "@oncall/agent/investigate";
import type { Db, Queryable } from "../database/postgres.js";
import { storable } from "../database/storable.js";
import { serialised } from "../database/transaction.js";
import {
  AWAITING_REPORT,
  INCIDENT_COLUMNS,
  type Incident,
  type Source,
  type Status,
} from "./incident.js";

/** The agent looks back one hour at most, so an older incident cannot be investigated well. */
const STALE_MINUTES = 30;
const MAX_FAILURE_CHARS = 500;

export interface Claim {
  /** Identifies this attempt in every later write, so that a replaced worker is ignored. */
  attempt: number;
  /** Which try this is since the incident was opened or reopened. */
  tries: number;
  alerts: unknown[];
  source: Source;
}

export class AttemptSuperseded extends Error {}

export class Attempts {
  constructor(private readonly db: Db) {}

  claim(id: number, maxTries: number): Promise<Claim | null> {
    return serialised(this.db, async (tx) => {
      const { rows } = await tx.query<Incident & { stale: boolean; earlier: number }>(
        `SELECT ${INCIDENT_COLUMNS}, reopened_attempts AS earlier,
           opened_at < now() - make_interval(mins => $2) AS stale
         FROM incident WHERE id = $1`,
        [id, STALE_MINUTES],
      );
      const incident = rows[0];
      if (!incident || !AWAITING_REPORT.includes(incident.status)) return null;
      const tried = incident.attempts - incident.earlier;

      // Model requests are limited, so do not spend them on problems that are over.
      if (incident.stale) return this.stop(tx, id, "dismissed", "too old to investigate");
      if (incident.resolvedAt && tried === 0) {
        return this.stop(tx, id, "dismissed", "resolved before it was investigated");
      }
      if (tried >= maxTries) {
        return this.stop(tx, id, "failed", `no report after ${tried} attempts`);
      }

      const attempt = incident.attempts + 1;
      await tx.query(
        "UPDATE incident SET status = 'investigating', attempts = $2, updated_at = now() WHERE id = $1",
        [id, attempt],
      );
      const alerts = await tx.query(
        `SELECT status, starts_at AS "startsAt", labels, annotations
         FROM alert WHERE incident_id = $1 ORDER BY starts_at, fingerprint`,
        [id],
      );
      return { attempt, tries: tried + 1, alerts: alerts.rows, source: incident.source };
    });
  }

  /** Safe to repeat. Throws AttemptSuperseded once another attempt has started. */
  async addStep(id: number, attempt: number, step: Step): Promise<void> {
    const { rows } = await this.db.query(
      `INSERT INTO step (incident_id, attempt, call, tool, args, output, failed)
       SELECT $1, $2::integer, $3, $4, $5::jsonb, $6, $7::boolean
       FROM incident WHERE id = $1 AND attempts = $2::integer
       ON CONFLICT (incident_id, attempt, call) DO UPDATE SET output = EXCLUDED.output
       RETURNING id`,
      [
        id,
        attempt,
        storable(step.call),
        storable(step.tool),
        JSON.stringify(storable(step.args)),
        storable(step.output),
        step.failed,
      ],
    );
    if (!rows.length) throw new AttemptSuperseded(`attempt ${attempt} was replaced`);
  }

  async complete(id: number, attempt: number, result: Result): Promise<void> {
    await this.db.query(
      `UPDATE incident SET
         status = CASE WHEN resolved_at IS NULL THEN 'reported' ELSE 'resolved' END,
         report = $3, failure = NULL, model_calls = $4, tokens = $5, updated_at = now()
       WHERE id = $1 AND attempts = $2 AND status = 'investigating'`,
      [id, attempt, JSON.stringify(storable(result.report)), result.modelCalls, result.tokens],
    );
  }

  async fail(id: number, attempt: number, reason: string): Promise<void> {
    await this.db.query(
      `UPDATE incident SET status = 'failed', failure = $3, updated_at = now()
       WHERE id = $1 AND attempts = $2 AND status = 'investigating'`,
      [id, attempt, storable(reason.slice(0, MAX_FAILURE_CHARS))],
    );
  }

  async pending(olderThanMs = 0): Promise<number[]> {
    const { rows } = await this.db.query<{ id: number }>(
      `SELECT id FROM incident WHERE status = ANY($1)
         AND opened_at <= now() - make_interval(secs => $2) ORDER BY id`,
      [AWAITING_REPORT, olderThanMs / 1000],
    );
    return rows.map((row) => row.id);
  }

  private async stop(tx: Queryable, id: number, status: Status, reason: string): Promise<null> {
    await tx.query(
      "UPDATE incident SET status = $2, failure = $3, updated_at = now() WHERE id = $1",
      [id, status, reason],
    );
    return null;
  }
}
