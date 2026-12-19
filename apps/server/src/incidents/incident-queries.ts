import { actionsOf } from "../actions/action-rows.js";
import { proposalFor } from "../actions/action.js";
import type { Db } from "../database/postgres.js";
import {
  INCIDENT_COLUMNS,
  type AlertRecord,
  type Incident,
  type IncidentDetail,
  type StepRecord,
} from "./incident.js";

export class IncidentQueries {
  constructor(private readonly db: Db) {}

  async ping(): Promise<void> {
    await this.db.query("SELECT 1");
  }

  async list(limit = 50): Promise<Incident[]> {
    const { rows } = await this.db.query<Incident>(
      `SELECT ${INCIDENT_COLUMNS} FROM incident ORDER BY id DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async get(id: number): Promise<IncidentDetail | null> {
    const found = await this.db.query<Incident>(
      `SELECT ${INCIDENT_COLUMNS} FROM incident WHERE id = $1`,
      [id],
    );
    const incident = found.rows[0];
    if (!incident) return null;
    const alerts = await this.db.query<AlertRecord>(
      `SELECT fingerprint, status, starts_at AS "startsAt", ends_at AS "endsAt", labels, annotations
       FROM alert WHERE incident_id = $1 ORDER BY starts_at, fingerprint`,
      [id],
    );
    const steps = await this.db.query<StepRecord>(
      `SELECT call, tool, args, output, failed, created_at AS "createdAt"
       FROM step WHERE incident_id = $1 AND attempt = $2 ORDER BY id`,
      [id, incident.attempts],
    );
    const actions = await actionsOf(this.db, id);
    return {
      ...incident,
      alerts: alerts.rows,
      steps: steps.rows,
      actions,
      proposal: proposalFor(incident, actions),
    };
  }
}
