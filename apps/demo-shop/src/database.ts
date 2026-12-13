import type { FastifyBaseLogger } from "fastify";
import pg from "pg";

export async function connectDatabase(url: string, poolSize: number, log: FastifyBaseLogger) {
  const db = new pg.Pool({
    connectionString: url,
    max: poolSize,
    connectionTimeoutMillis: 1000,
    query_timeout: 5000,
  });
  // Without listeners, a dropped database connection would end the process.
  const onError = (error: Error) => log.error({ err: String(error) }, "database connection lost");
  db.on("error", onError);
  db.on("connect", (client) => client.on("error", onError));
  await db.query(
    "CREATE TABLE IF NOT EXISTS orders (id uuid PRIMARY KEY, sku text NOT NULL, quantity int NOT NULL)",
  );
  return db;
}
