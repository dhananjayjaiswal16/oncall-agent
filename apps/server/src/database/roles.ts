import pg from "pg";
import type { Db } from "./postgres.js";

export type Role = "oncall_api" | "oncall_worker" | "oncall_runner";

/**
 * What each process may do to the database. The action table is what the runner obeys, so only the
 * API, which checks the operator, may add to it.
 */
const GRANTS: Record<Role, string[]> = {
  oncall_api: [
    "SELECT, INSERT, UPDATE, DELETE ON incident, alert, step, action, demo_run, connection, log_upload",
  ],
  oncall_worker: [
    "SELECT ON incident, alert, step, action, connection, log_upload",
    "UPDATE (status, attempts, report, failure, model_calls, tokens, updated_at) ON incident",
    "INSERT, UPDATE ON step",
  ],
  oncall_runner: ["SELECT ON incident, action", "UPDATE ON action"],
};

export const ROLES = Object.keys(GRANTS) as Role[];

/** Creates the roles, or brings their passwords and rights up to date. Run by the owner. */
export async function createRoles(db: Db, passwords: Record<Role, string>): Promise<void> {
  await db.transaction(async (tx) => {
    for (const role of ROLES) {
      const { rows } = await tx.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [role]);
      const verb = rows.length ? "ALTER" : "CREATE";
      await tx.query(`${verb} ROLE ${role} LOGIN PASSWORD ${pg.escapeLiteral(passwords[role])}`);
      await tx.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`);
      await tx.query(`GRANT SELECT ON schema_version TO ${role}`);
      for (const grant of GRANTS[role]) await tx.query(`GRANT ${grant} TO ${role}`);
    }
  });
}
