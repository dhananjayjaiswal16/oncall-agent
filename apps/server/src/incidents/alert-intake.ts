import type { Db, Queryable } from "../database/postgres.js";
import { serialised } from "../database/transaction.js";
import type { IncomingAlert } from "./alertmanager.js";
import type { Source, Status } from "./incident.js";

/** How long an incident keeps collecting alerts, and how long a flapping alert returns to it. */
export const JOIN_MINUTES = 15;

interface Placement {
  id: number;
  needsInvestigation: boolean;
}

interface Candidate {
  id: number;
  status: Status;
  resolvedAt: Date | null;
}

export class AlertIntake {
  constructor(private readonly db: Db) {}

  ingest(alerts: IncomingAlert[], source: Source = "demo"): Promise<number[]> {
    return serialised(this.db, async (tx) => {
      const toInvestigate: number[] = [];
      const touched = new Set<number>();

      for (const alert of alerts) {
        const known = await this.updateKnown(tx, alert);
        if (known !== undefined) {
          touched.add(known);
          continue;
        }
        if (alert.status === "resolved" || (await this.isOutdated(tx, alert))) continue;

        const { id, needsInvestigation } = await this.place(tx, alert, source);
        if (needsInvestigation) toInvestigate.push(id);
        await this.attach(tx, id, alert);
        touched.add(id);
        for (const other of await this.closeSuperseded(tx, alert)) touched.add(other);
      }

      for (const id of touched) await this.refreshStatus(tx, id);
      return toInvestigate;
    });
  }

  /** A problem that the operator described: always an incident of its own. */
  report(alert: IncomingAlert, title: string): Promise<number> {
    return serialised(this.db, async (tx) => {
      const { rows } = await tx.query<{ id: number }>(
        "INSERT INTO incident (title, source) VALUES ($1, 'app') RETURNING id",
        [title],
      );
      await this.attach(tx, rows[0]!.id, alert);
      return rows[0]!.id;
    });
  }

  private async updateKnown(tx: Queryable, alert: IncomingAlert): Promise<number | undefined> {
    const { rows } = await tx.query<{ incident_id: number }>(
      // A resolved alert stays resolved: a late "firing" notification must not reopen it.
      `UPDATE alert SET
         status = CASE WHEN status = 'resolved' THEN status ELSE $3 END,
         ends_at = coalesce(ends_at, $4)
       WHERE fingerprint = $1 AND starts_at = $2 RETURNING incident_id`,
      [alert.fingerprint, alert.startsAt, alert.status, alert.endsAt],
    );
    return rows[0]?.incident_id;
  }

  private async isOutdated(tx: Queryable, alert: IncomingAlert): Promise<boolean> {
    const { rows } = await tx.query(
      "SELECT 1 FROM alert WHERE fingerprint = $1 AND starts_at > $2",
      [alert.fingerprint, alert.startsAt],
    );
    return rows.length > 0;
  }

  /**
   * The incident a new alert belongs to: the one it was already part of if that is still open or
   * recently closed, else any recent open one, else a new one.
   */
  private async place(tx: Queryable, alert: IncomingAlert, source: Source): Promise<Placement> {
    const found =
      (await this.findByFingerprint(tx, alert.fingerprint, source)) ??
      (await this.findRecent(tx, source));
    if (!found) return { id: await this.create(tx, alert, source), needsInvestigation: true };

    const needsInvestigation = found.status === "dismissed" && found.resolvedAt !== null;
    if (needsInvestigation) await this.reopen(tx, found.id);
    return { id: found.id, needsInvestigation };
  }

  private async findByFingerprint(tx: Queryable, fingerprint: string, source: Source) {
    const { rows } = await tx.query<Candidate>(
      `SELECT i.id, i.status, i.resolved_at AS "resolvedAt"
       FROM incident i JOIN alert a ON a.incident_id = i.id
       WHERE a.fingerprint = $1 AND i.source = $3
         AND (i.resolved_at IS NULL OR i.resolved_at > now() - make_interval(mins => $2))
       ORDER BY i.id DESC LIMIT 1`,
      [fingerprint, JOIN_MINUTES, source],
    );
    return rows[0];
  }

  private async findRecent(tx: Queryable, source: Source) {
    const { rows } = await tx.query<Candidate>(
      `SELECT id, status, resolved_at AS "resolvedAt" FROM incident
       WHERE resolved_at IS NULL AND status <> 'dismissed' AND source = $2
         AND opened_at > now() - make_interval(mins => $1)
       ORDER BY id DESC LIMIT 1`,
      [JOIN_MINUTES, source],
    );
    return rows[0];
  }

  private async create(tx: Queryable, { labels }: IncomingAlert, source: Source): Promise<number> {
    const { alertname = "Alert", service = "unknown" } = labels;
    const { rows } = await tx.query<{ id: number }>(
      "INSERT INTO incident (title, source) VALUES ($1, $2) RETURNING id",
      [`${alertname} on ${service}`, source],
    );
    return rows[0]!.id;
  }

  /** Earlier attempts stay counted, to fence off old workers, but no longer count as tries. */
  private async reopen(tx: Queryable, id: number): Promise<void> {
    await tx.query(
      `UPDATE incident SET status = 'open', failure = NULL, opened_at = now(),
         reopened_attempts = attempts
       WHERE id = $1`,
      [id],
    );
  }

  private async attach(tx: Queryable, id: number, alert: IncomingAlert): Promise<void> {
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
  }

  /** The same alert starting again means an earlier "resolved" notification was lost. */
  private async closeSuperseded(tx: Queryable, alert: IncomingAlert): Promise<number[]> {
    const { rows } = await tx.query<{ incident_id: number }>(
      `UPDATE alert SET status = 'resolved', ends_at = $2
       WHERE fingerprint = $1 AND starts_at < $2 AND status = 'firing' RETURNING incident_id`,
      [alert.fingerprint, alert.startsAt],
    );
    return rows.map((row) => row.incident_id);
  }

  private async refreshStatus(tx: Queryable, id: number): Promise<void> {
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
}
