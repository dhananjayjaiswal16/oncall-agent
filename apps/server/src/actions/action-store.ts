import type { Db } from "../database/postgres.js";
import { storable } from "../database/storable.js";
import { serialised } from "../database/transaction.js";
import { INCIDENT_COLUMNS, type Incident } from "../incidents/incident.js";
import { ACTION_COLUMNS, actionsOf } from "./action-rows.js";
import { proposalFor, type ActionRecord, type Proposal } from "./action.js";

/** How long an approval is good for. A fix that is late may no longer be the right one. */
const APPROVAL_SECONDS = 300;
/** Longer than any action takes, so one still running has lost its runner. */
const LOST_AFTER_SECONDS = 120;
const MAX_DETAIL_CHARS = 500;

export class ActionStore {
  constructor(private readonly db: Db) {}

  /**
   * Records the approval of exactly what the operator saw. Returns null if the incident no longer
   * proposes that: the report changed, the alert cleared or someone else approved it first.
   */
  approve(incidentId: number, seen: Proposal): Promise<ActionRecord | null> {
    return serialised(this.db, async (tx) => {
      const { rows } = await tx.query<Incident>(
        `SELECT ${INCIDENT_COLUMNS} FROM incident WHERE id = $1`,
        [incidentId],
      );
      const incident = rows[0];
      const proposal = incident && proposalFor(incident, await actionsOf(tx, incidentId));
      const matches =
        proposal?.kind === seen.kind &&
        proposal.service === seen.service &&
        proposal.attempt === seen.attempt;
      if (!matches) return null;

      const added = await tx.query<ActionRecord>(
        `INSERT INTO action (incident_id, attempt, kind, service, expires_at)
         VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5))
         RETURNING ${ACTION_COLUMNS}`,
        [incidentId, seen.attempt, seen.kind, seen.service, APPROVAL_SECONDS],
      );
      return added.rows[0]!;
    });
  }

  /** Taken at most once, while the approval lasts and the problem it was for is still there. */
  async claim(id: number): Promise<ActionRecord | null> {
    const { rows } = await this.db.query<ActionRecord>(
      `UPDATE action SET status = 'running', started_at = now()
       WHERE id = $1 AND status = 'approved' AND expires_at > now()
         AND EXISTS (SELECT 1 FROM incident i WHERE i.id = action.incident_id
                     AND i.status = 'reported' AND i.attempts = action.attempt)
       RETURNING ${ACTION_COLUMNS}`,
      [id],
    );
    if (rows[0]) return rows[0];
    await this.db.query(
      `UPDATE action SET status = 'expired', finished_at = now(),
         detail = 'the problem it was approved for was no longer there'
       WHERE id = $1 AND status = 'approved' AND expires_at > now()`,
      [id],
    );
    await this.expire();
    return null;
  }

  async finish(id: number, status: "succeeded" | "failed", detail: string): Promise<void> {
    await this.db.query(
      `UPDATE action SET status = $2, detail = $3, finished_at = now()
       WHERE id = $1 AND status = 'running'`,
      [id, status, storable(detail.slice(0, MAX_DETAIL_CHARS))],
    );
  }

  /** Both the API and the runner do this, so that a missing runner leaves nothing hanging. */
  async expire(): Promise<void> {
    await this.db.query(
      `UPDATE action SET status = 'expired', finished_at = now(),
         detail = 'the approval ran out before it was carried out'
       WHERE status = 'approved' AND expires_at <= now()`,
    );
  }

  /** Closes what can no longer happen, and returns the approvals still waiting to be carried out. */
  async sweep(): Promise<number[]> {
    await this.expire();
    // Never repeated: it may already have happened, and a person should look first.
    await this.db.query(
      `UPDATE action SET status = 'failed', finished_at = now(),
         detail = 'interrupted: check the service before approving again'
       WHERE status = 'running' AND started_at < now() - make_interval(secs => $1)`,
      [LOST_AFTER_SECONDS],
    );
    const { rows } = await this.db.query<{ id: number }>(
      "SELECT id FROM action WHERE status = 'approved' ORDER BY id",
    );
    return rows.map((row) => row.id);
  }
}
