import type { Queryable } from "../database/postgres.js";
import type { ActionRecord } from "./action.js";

export const ACTION_COLUMNS = `id, attempt, kind, service, status, approved_at AS "approvedAt",
  expires_at AS "expiresAt", finished_at AS "finishedAt", detail`;

export async function actionsOf(db: Queryable, incidentId: number): Promise<ActionRecord[]> {
  const { rows } = await db.query<ActionRecord>(
    `SELECT ${ACTION_COLUMNS} FROM action WHERE incident_id = $1 ORDER BY id`,
    [incidentId],
  );
  return rows;
}
