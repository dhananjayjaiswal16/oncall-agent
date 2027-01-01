import type { Db, Queryable } from "./postgres.js";
import { serialised } from "./transaction.js";

/** Applied in order and never edited once released: add a new one instead. */
const MIGRATIONS: string[][] = [
  [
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
  ],
  // Keep the steps of every attempt, in an order that a live view can resume from.
  [
    "ALTER TABLE step DROP CONSTRAINT step_pkey",
    "ALTER TABLE step ADD COLUMN id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY",
    "ALTER TABLE step ADD COLUMN attempt integer NOT NULL DEFAULT 1",
    // Until now only the latest attempt's steps were kept.
    `UPDATE step SET attempt = greatest(incident.attempts, 1)
     FROM incident WHERE incident.id = step.incident_id`,
    "ALTER TABLE step ADD UNIQUE (incident_id, attempt, call)",
    "ALTER TABLE incident ADD COLUMN reopened_attempts integer NOT NULL DEFAULT 0",
  ],
  // Announce every change, whoever makes it, so that a live view never has to poll.
  [
    `CREATE FUNCTION announce_incident() RETURNS trigger LANGUAGE plpgsql AS $$
     BEGIN
       PERFORM pg_notify('incident_changed', to_jsonb(NEW)->>TG_ARGV[0]);
       RETURN NULL;
     END $$`,
    ...[
      ["incident", "id"],
      ["alert", "incident_id"],
      ["step", "incident_id"],
    ].map(
      ([table, column]) =>
        `CREATE TRIGGER announce AFTER INSERT OR UPDATE ON ${table}
         FOR EACH ROW EXECUTE FUNCTION announce_incident('${column}')`,
    ),
  ],
  // Actions an operator approved, and their verdict on a report.
  [
    "ALTER TABLE incident ADD COLUMN rating text CHECK (rating IN ('correct', 'wrong'))",
    `CREATE TABLE action (
       id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
       incident_id integer NOT NULL REFERENCES incident ON DELETE CASCADE,
       attempt integer NOT NULL,
       kind text NOT NULL,
       service text NOT NULL,
       status text NOT NULL DEFAULT 'approved',
       approved_at timestamptz NOT NULL DEFAULT now(),
       expires_at timestamptz NOT NULL,
       started_at timestamptz,
       finished_at timestamptz,
       detail text
     )`,
    // One approval acts once: another is possible only after it came to nothing.
    `CREATE UNIQUE INDEX one_action_per_report ON action (incident_id, attempt)
     WHERE status IN ('approved', 'running', 'succeeded')`,
    `CREATE TRIGGER announce AFTER INSERT OR UPDATE ON action
     FOR EACH ROW EXECUTE FUNCTION announce_incident('incident_id')`,
  ],
  // Faults that visitors switched on, which is what limits how often they can.
  [
    `CREATE TABLE demo_run (
       id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
       fault text NOT NULL,
       started_at timestamptz NOT NULL DEFAULT now(),
       clears_at timestamptz NOT NULL,
       cleared_at timestamptz
     )`,
  ],
  // The operator's own application: how to reach it, and which incidents are about it.
  [
    `ALTER TABLE incident ADD COLUMN source text NOT NULL DEFAULT 'demo'
     CHECK (source IN ('demo', 'app'))`,
    `CREATE TABLE connection (
       id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
       password_hash text,
       gemini_key text,
       settings jsonb NOT NULL DEFAULT '{}'
     )`,
    "INSERT INTO connection DEFAULT VALUES",
    `CREATE TABLE log_upload (
       name text PRIMARY KEY,
       content text NOT NULL,
       created_at timestamptz NOT NULL DEFAULT now()
     )`,
  ],
];

/** Reads only, so that a role which may not change the schema can still start. */
async function version(db: Queryable): Promise<number> {
  const { rows } = await db.query<{ found: boolean }>(
    "SELECT to_regclass('schema_version') IS NOT NULL AS found",
  );
  if (!rows[0]!.found) return 0;
  const latest = await db.query<{ version: number }>(
    "SELECT coalesce(max(version), 0) AS version FROM schema_version",
  );
  return latest.rows[0]!.version;
}

export async function migrate(db: Db, target = MIGRATIONS.length): Promise<void> {
  if ((await version(db)) >= target) return;
  // The API and the worker start together, so this takes the lock too.
  await serialised(db, async (tx) => {
    await tx.query("CREATE TABLE IF NOT EXISTS schema_version (version integer PRIMARY KEY)");
    for (let next = await version(tx); next < target; next++) {
      for (const statement of MIGRATIONS[next]!) await tx.query(statement);
      await tx.query("INSERT INTO schema_version (version) VALUES ($1)", [next + 1]);
    }
  });
}
