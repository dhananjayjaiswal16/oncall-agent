import pg from "pg";
import { createService } from "./base.js";
import { addGatewayRoutes } from "./gateway.js";
import { addInventoryRoutes } from "./inventory.js";
import { addOrderRoutes, startPoolLeak } from "./orders.js";
import { runTraffic } from "./traffic.js";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const name = env("SERVICE");

{
  const service = createService({
    service: name,
    version: process.env.VERSION,
    logFile: process.env.LOG_FILE,
  });

  if (name === "gateway") {
    addGatewayRoutes(service, env("ORDERS_URL"));
  } else if (name === "traffic") {
    // 5 checkouts a second normally, 40 during a spike.
    void runTraffic(env("GATEWAY_URL"), () => (service.faults.has("traffic-spike") ? 25 : 200));
  } else if (name === "inventory") {
    addInventoryRoutes(service);
  } else if (name === "orders") {
    const poolSize = 5;
    const db = new pg.Pool({
      connectionString: env("DATABASE_URL"),
      max: poolSize,
      connectionTimeoutMillis: 1000,
      query_timeout: 5000,
    });
    // Without listeners, a dropped database connection would end the process.
    const onDbError = (error: Error) =>
      service.app.log.error({ err: String(error) }, "database connection lost");
    db.on("error", onDbError);
    db.on("connect", (client) => client.on("error", onDbError));
    await db.query(
      "CREATE TABLE IF NOT EXISTS orders (id uuid PRIMARY KEY, sku text NOT NULL, quantity int NOT NULL)",
    );
    addOrderRoutes(service, { db, inventoryUrl: env("INVENTORY_URL"), poolSize });
    startPoolLeak(service, db, poolSize);
  } else if (name === "alert-sink") {
    // Stands in for the agent's webhook until the API exists.
    const received: unknown[] = [];
    service.app.post("/alerts", async (request) => {
      received.push(request.body);
      received.splice(0, received.length - 50);
      request.log.info({ alert: request.body }, "alert received");
      return { ok: true };
    });
    service.app.get("/alerts", async () => received);
  } else {
    throw new Error(`unknown SERVICE: ${name}`);
  }

  await service.app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 8080) });

  for (const signal of ["SIGINT", "SIGTERM"] as const) {
    process.once(signal, () => void service.app.close().then(() => process.exit(0)));
  }
}
