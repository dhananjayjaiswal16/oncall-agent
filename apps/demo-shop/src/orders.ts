import { randomUUID } from "node:crypto";
import { Gauge } from "@prometheus-io/client";
import type { Service } from "./base.js";

/** Where a bad configuration change points orders. Nothing listens on that port. */
const WRONG_INVENTORY_URL = "http://inventory:8081";

export interface Db {
  query(text: string, values?: unknown[]): Promise<unknown>;
  connect(): Promise<{ query(text: string): Promise<unknown>; release(): void }>;
  totalCount: number;
  idleCount: number;
  waitingCount: number;
}

export interface OrderDeps {
  db: Db;
  inventoryUrl: string;
  poolSize: number;
  timeoutMs?: number;
  slowQuerySeconds?: number;
}

export function addOrderRoutes(
  { app, faults, registry, version, whenEnabled, whenCured }: Service,
  { db, inventoryUrl, poolSize, timeoutMs = 1500, slowQuerySeconds = 1.5 }: OrderDeps,
): void {
  whenEnabled("bad-config", () => {
    app.log.info(
      { event: "config_change", key: "INVENTORY_URL", value: WRONG_INVENTORY_URL },
      "configuration reloaded",
    );
  });
  whenEnabled("bad-deploy", () => {
    app.log.info(
      { event: "deployment", release: "1.1.0", previous: version, change: "new bulk discount" },
      "release deployed",
    );
  });

  whenCured("bad-config", () => {
    app.log.info(
      { event: "config_change", key: "INVENTORY_URL", value: inventoryUrl, change: "reverted" },
      "configuration reverted",
    );
  });
  whenCured("bad-deploy", () => {
    app.log.info(
      { event: "deployment", release: version, previous: "1.1.0", change: "rollback" },
      "release rolled back",
    );
  });

  new Gauge({
    name: "db_pool_in_use_ratio",
    help: "Share of database connections in use",
    registers: [registry],
    collect() {
      this.set((db.totalCount - db.idleCount) / poolSize);
    },
  });
  new Gauge({
    name: "db_pool_waiting",
    help: "Requests waiting for a database connection",
    registers: [registry],
    collect() {
      this.set(db.waitingCount);
    },
  });

  app.post<{ Body: { sku: string; quantity: number } }>(
    "/orders",
    {
      schema: {
        body: {
          type: "object",
          required: ["sku", "quantity"],
          additionalProperties: false,
          properties: {
            sku: { type: "string", minLength: 1, maxLength: 40 },
            quantity: { type: "integer", minimum: 1, maximum: 100 },
          },
        },
      },
    },
    async (request, reply) => {
      const { sku, quantity } = request.body;

      if (faults.has("bad-deploy") && quantity > 1) {
        request.log.error(
          { err: "TypeError: Cannot read properties of undefined (reading 'rate')" },
          "bulk discount calculation failed",
        );
        return reply.code(500).send({ error: "internal error" });
      }

      try {
        const base = faults.has("bad-config") ? WRONG_INVENTORY_URL : inventoryUrl;
        const stock = await fetch(`${base}/stock/${encodeURIComponent(sku)}`, {
          signal: AbortSignal.timeout(timeoutMs),
        });
        if (!stock.ok) throw new Error(`inventory returned ${stock.status}`);
      } catch (error) {
        const { cause } = error as Error;
        request.log.error(
          {
            err: String(error),
            ...(cause instanceof Error ? { reason: cause.toString() } : {}),
            timeoutMs,
          },
          "inventory request failed",
        );
        return reply.code(502).send({ error: "inventory unavailable" });
      }

      const id = randomUUID();
      try {
        if (faults.has("slow-query") && quantity === 3) {
          const started = Date.now();
          await db.query("SELECT pg_sleep($1)", [slowQuerySeconds]);
          request.log.warn(
            {
              query: "SELECT count(*) FROM orders WHERE sku = $1",
              plan: "Seq Scan on orders",
              ms: Date.now() - started,
            },
            "slow database query",
          );
        }
        if (faults.has("disk-full")) {
          throw new Error('could not extend file "base/16384/2619": No space left on device');
        }
        await db.query("INSERT INTO orders (id, sku, quantity) VALUES ($1, $2, $3)", [
          id,
          sku,
          quantity,
        ]);
      } catch (error) {
        request.log.error(
          { err: String(error), inUse: db.totalCount - db.idleCount, waiting: db.waitingCount },
          "could not save order",
        );
        return reply.code(503).send({ error: "database unavailable" });
      }
      return reply.code(201).send({ id });
    },
  );
}

export function startPoolLeak(
  { app, faults }: Service,
  db: Db,
  poolSize: number,
  everyMs = 1000,
): void {
  const held: { release(): void }[] = [];
  let busy = false;

  const holdOrRelease = async () => {
    if (busy) return;
    busy = true;
    try {
      if (faults.has("db-pool-exhausted")) {
        while (held.length < poolSize && faults.has("db-pool-exhausted")) {
          held.push(await db.connect());
          app.log.warn({ held: held.length, poolSize }, "connection checked out by report job");
        }
      } else {
        while (held.length) held.pop()?.release();
      }
    } catch (error) {
      app.log.error({ err: String(error) }, "report job could not get a connection");
    } finally {
      busy = false;
    }
  };
  setInterval(() => void holdOrRelease(), everyMs).unref();
}
