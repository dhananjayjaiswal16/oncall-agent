import type { Db, Queryable } from "./postgres.js";

/** Any number will do, as long as every writer of this database uses the same one. */
const LOCK = 727_001;

export function serialised<T>(db: Db, work: (tx: Queryable) => Promise<T>): Promise<T> {
  return db.transaction(async (tx) => {
    await tx.query("SELECT pg_advisory_xact_lock($1)", [LOCK]);
    return work(tx);
  });
}
