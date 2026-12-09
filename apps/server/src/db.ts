import pg from "pg";

export interface Queryable {
  query<Row = Record<string, unknown>>(text: string, values?: unknown[]): Promise<{ rows: Row[] }>;
}

/** The part of Postgres the store needs, so that tests can run it in memory. */
export interface Db extends Queryable {
  transaction<T>(work: (tx: Queryable) => Promise<T>): Promise<T>;
}

export function postgres(
  url: string,
  onError: (error: Error) => void,
): Db & { end(): Promise<void> } {
  const pool = new pg.Pool({ connectionString: url, connectionTimeoutMillis: 5000 });
  // Without a listener, a database restart would end the process.
  pool.on("error", onError);

  return {
    query: async <Row>(text: string, values?: unknown[]) => {
      const result = await pool.query(text, values);
      return { rows: result.rows as Row[] };
    },
    async transaction(work) {
      const client = await pool.connect();
      let broken = false;
      client.on("error", onError);
      try {
        await client.query("BEGIN");
        const result = await work({
          query: async <Row>(text: string, values?: unknown[]) => {
            const { rows } = await client.query(text, values);
            return { rows: rows as Row[] };
          },
        });
        await client.query("COMMIT");
        return result;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {
          broken = true;
        });
        throw error;
      } finally {
        client.off("error", onError);
        client.release(broken);
      }
    },
    end: () => pool.end(),
  };
}
