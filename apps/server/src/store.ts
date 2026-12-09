import type { Result, Step } from "@oncall/agent/investigate";
import type { Db, Queryable } from "./db.js";
import { storable } from "./storable.js";
import type { IncomingAlert } from "./webhook.js";

export type Status = "open" | "investigating" | "reported" | "resolved" | "failed" | "dismissed";

export interface Incident {
  id: number;
  title: string;
  status: Status;
  openedAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  attempts: number;
  report: Result["report"] | null;
  failure: string | null;
  modelCalls: number | null;
  tokens: number | null;
}

/** How long an incident keeps collecting alerts, and how long a flapping alert returns to it. */
const JOIN_MINUTES = 15;
/** The agent looks back one hour at most, so an older incident cannot be investigated well. */
const STALE_MINUTES = 30;
/** Any number will do, as long as every writer of this database uses the same one. */
const LOCK = 727_001;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS incident (
     id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
     title text NOT NULL,
     status text NOT NULL DEFAULT 'open',
     opened_at timestamptz NOT NULL DEFAULT now(),
     updated_at timestamptz NOT NULL DEFAULT now(),
     resolved_at timestamptz,
     attempts integer NOT NULL DEFAULT 0,
     report jsonb,
     failure text,
     model_calls integer,
     tokens integer
   )`,
  `CREATE TABLE IF NOT EXISTS alert (
     incident_id integer NOT NULL REFERENCES incident ON DELETE CASCADE,
     fingerprint text NOT NULL,
     starts_at timestamptz NOT NULL,
     ends_at timestamptz,
     status text NOT NULL,
     labels jsonb NOT NULL,
     annotations jsonb NOT NULL,
     PRIMARY KEY (fingerprint, starts_at)
   )`,
  `CREATE TABLE IF NOT EXISTS step (
     incident_id integer NOT NULL REFERENCES incident ON DELETE CASCADE,
     call text NOT NULL,
     tool text NOT NULL,
     args jsonb NOT NULL,
     output text NOT NULL,
     failed boolean NOT NULL,
     created_at timestamptz NOT NULL DEFAULT now(),
     PRIMARY KEY (incident_id, call)
   )`,
];

const COLUMNS = `id, title, status, opened_at AS "openedAt", updated_at AS "updatedAt",
  resolved_at AS "resolvedAt", attempts, report, failure, model_calls AS "modelCalls", tokens`;

const serialised = <T>(db: Db, work: (tx: Queryable) => Promise<T>) =>
  db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
    return work(tx);
  });

export class Store {
  constructor(private readonly db: Db) {}

  /** The API and the worker start together, so table creation takes the lock too. */
  async migrate(): Promise<void> {
    await serialised(this.db, async (tx) => {
      for (const statement of SCHEMA) await tx.query(statement);
    });
  }

  /** Records a webhook. Returns the ids of incidents that now need investigating. */
  async ingest(alerts: IncomingAlert[]): Promise<number[]> {
    return serialised(this.db, async (tx) => {
      const opened: number[] = [];
      const touched = new Set<number>();

      for (const alert of alerts) {
        const known = await tx.query<{ incident_id: number }>(
          // A resolved alert stays resolved: a late "firing" notification must not reopen it.
          `UPDATE alert SET
             status = CASE WHEN status = 'resolved' THEN status ELSE $3 END,
             ends_at = coalesce(ends_at, $4)
           WHERE fingerprint = $1 AND starts_at = $2 RETURNING incident_id`,
          [alert.fingerprint, alert.startsAt, alert.status, alert.endsAt],
        );
        if (known.rows[0]) {
          touched.add(known.rows[0].incident_id);
          continue;
        }
        if (alert.status === "resolved") continue;
        const newer = await tx.query(
          "SELECT 1 FROM alert WHERE fingerprint = $1 AND starts_at > $2",
          [alert.fingerprint, alert.startsAt],
        );
        if (newer.rows.length) continue; // a notification that arrived out of order

        const { id, reopened } = await this.incidentFor(tx, alert);
        if (reopened) opened.push(id);
        await tx.query(
          `INSERT INTO alert (incident_id, fingerprint, starts_at, status, labels, annotations)
           VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            id,
            alert.fingerprint,
            alert.startsAt,
            alert.status,
            JSON.stringify(alert.labels),
            JSON.stringify(alert.annotations),
          ],
        );
        touched.add(id);

        // The same alert starting again means an earlier "resolved" notification was lost.
        const superseded = await tx.query<{ incident_id: number }>(
          `UPDATE alert SET status = 'resolved', ends_at = $2
           WHERE fingerprint = $1 AND starts_at < $2 AND status = 'firing' RETURNING incident_id`,
          [alert.fingerprint, alert.startsAt],
        );
        for (const row of superseded.rows) touched.add(row.incident_id);
      }

      for (const id of touched) {
        await tx.query(
          `UPDATE incident SET updated_at = now(),
             resolved_at = CASE WHEN firing.any THEN NULL ELSE coalesce(resolved_at, now()) END,
             status = CASE
               WHEN status = 'reported' AND NOT firing.any THEN 'resolved'
               WHEN status = 'resolved' AND firing.any THEN 'reported'
               ELSE status END
           FROM (SELECT count(*) > 0 AS any FROM alert
                 WHERE incident_id = $1 AND status = 'firing') AS firing
           WHERE id = $1`,
          [id],
        );
      }
      return opened;
    });
  }

  /**
   * The incident a new alert belongs to: the one it was already part of if that is still open or
   * recently closed, else any recent open one, else a new one. "reopened" means it needs work.
   */
  private async incidentFor(tx: Queryable, alert: IncomingAlert) {
    type Found = { id: number; status: Status; resolvedAt: Date | null };
    const same = await tx.query<Found>(
      `SELECT i.id, i.status, i.resolved_at AS "resolvedAt"
       FROM incident i JOIN alert a ON a.incident_id = i.id
       WHERE a.fingerprint = $1
         AND (i.resolved_at IS NULL OR i.resolved_at > now() - make_interval(mins => $2))
       ORDER BY i.id DESC LIMIT 1`,
      [alert.fingerprint, JOIN_MINUTES],
    );
    const found =
      same.rows[0] ??
      (
        await tx.query<Found>(
          `SELECT id, status, resolved_at AS "resolvedAt" FROM incident
           WHERE resolved_at IS NULL AND status <> 'dismissed'
             AND opened_at > now() - make_interval(mins => $1)
           ORDER BY id DESC LIMIT 1`,
          [JOIN_MINUTES],
        )
      ).rows[0];

    if (!found) {
      const { alertname = "Alert", service = "unknown" } = alert.labels;
      const created = await tx.query<{ id: number }>(
        "INSERT INTO incident (title) VALUES ($1) RETURNING id",
        [`${alertname} on ${service}`],
      );
      return { id: created.rows[0]!.id, reopened: true };
    }
    // It went away before anyone looked, and now it is back.
    const reopened = found.status === "dismissed" && found.resolvedAt !== null;
    if (reopened) {
      await tx.query(
        "UPDATE incident SET status = 'open', failure = NULL, opened_at = now() WHERE id = $1",
        [found.id],
      );
    }
    return { id: found.id, reopened };
  }

  /**
   * Starts an attempt at investigating, or returns null when there is nothing to do.
   * The attempt number guards later writes, so a worker presumed dead cannot overwrite its successor.
   */
  async claim(id: number, maxAttempts: number) {
    return serialised(this.db, async (tx) => {
      const found = await tx.query<Incident & { stale: boolean }>(
        `SELECT ${COLUMNS}, opened_at < now() - make_interval(mins => $2) AS stale
         FROM incident WHERE id = $1`,
        [id, STALE_MINUTES],
      );
      const incident = found.rows[0];
      if (!incident || !["open", "investigating"].includes(incident.status)) return null;

      const stop = async (status: Status, reason: string) => {
        await tx.query(
          "UPDATE incident SET status = $2, failure = $3, updated_at = now() WHERE id = $1",
          [id, status, reason],
        );
        return null;
      };
      // Model requests are limited, so do not spend them on problems that are over.
      if (incident.stale) return stop("dismissed", "too old to investigate");
      if (incident.resolvedAt && incident.attempts === 0) {
        return stop("dismissed", "resolved before it was investigated");
      }
      if (incident.attempts >= maxAttempts) {
        return stop("failed", `no report after ${incident.attempts} attempts`);
      }

      const attempt = incident.attempts + 1;
      await tx.query(
        "UPDATE incident SET status = 'investigating', attempts = $2, updated_at = now() WHERE id = $1",
        [id, attempt],
      );
      await tx.query("DELETE FROM step WHERE incident_id = $1", [id]);
      const alerts = await tx.query(
        `SELECT status, starts_at AS "startsAt", labels, annotations
         FROM alert WHERE incident_id = $1 ORDER BY starts_at, fingerprint`,
        [id],
      );
      return { attempt, alerts: alerts.rows };
    });
  }

  async addStep(id: number, attempt: number, step: Step): Promise<void> {
    await this.db.query(
      `INSERT INTO step (incident_id, call, tool, args, output, failed)
       SELECT $1, $3, $4, $5, $6, $7 FROM incident WHERE id = $1 AND attempts = $2
       ON CONFLICT (incident_id, call) DO NOTHING`,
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
      [id, attempt, storable(reason.slice(0, MAX_FAILURE))],
    );
  }

  /** Incidents still waiting for a report that are at least this old. */
  async pending(olderThanMs = 0): Promise<number[]> {
    const { rows } = await this.db.query<{ id: number }>(
      `SELECT id FROM incident WHERE status IN ('open', 'investigating')
         AND opened_at <= now() - make_interval(secs => $1) ORDER BY id`,
      [olderThanMs / 1000],
    );
    return rows.map((row) => row.id);
  }

  async list(limit = 50): Promise<Incident[]> {
    const { rows } = await this.db.query<Incident>(
      `SELECT ${COLUMNS} FROM incident ORDER BY id DESC LIMIT $1`,
      [limit],
    );
    return rows;
  }

  async get(id: number) {
    const found = await this.db.query<Incident>(`SELECT ${COLUMNS} FROM incident WHERE id = $1`, [
      id,
    ]);
    if (!found.rows[0]) return null;
    const alerts = await this.db.query(
      `SELECT fingerprint, status, starts_at AS "startsAt", ends_at AS "endsAt", labels, annotations
       FROM alert WHERE incident_id = $1 ORDER BY starts_at, fingerprint`,
      [id],
    );
    const steps = await this.db.query(
      // "c10" must come after "c9".
      `SELECT call, tool, args, output, failed, created_at AS "createdAt"
       FROM step WHERE incident_id = $1 ORDER BY length(call), call`,
      [id],
    );
    return { ...found.rows[0], alerts: alerts.rows, steps: steps.rows };
  }
}

const MAX_FAILURE = 500;
