import { addAlertSinkRoutes } from "./alert-sink.js";
import { createService, type Service } from "./base.js";
import { connectDatabase } from "./database.js";
import { addGatewayRoutes } from "./gateway.js";
import { addInventoryRoutes } from "./inventory.js";
import { addOrderRoutes, startPoolLeak } from "./orders.js";
import { runTraffic } from "./traffic.js";

const env = (name: string): string => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is required`);
  return value;
};

const ROLES: Record<string, (service: Service) => void | Promise<void>> = {
  gateway: (service) => addGatewayRoutes(service, env("ORDERS_URL")),
  inventory: (service) => addInventoryRoutes(service),
  "alert-sink": addAlertSinkRoutes,
  traffic: (service) => {
    // 5 checkouts a second normally, 40 during a spike.
    void runTraffic(env("GATEWAY_URL"), () => (service.faults.has("traffic-spike") ? 25 : 200));
  },
  orders: async (service) => {
    const poolSize = 5;
    const db = await connectDatabase(env("DATABASE_URL"), poolSize, service.app.log);
    addOrderRoutes(service, { db, inventoryUrl: env("INVENTORY_URL"), poolSize });
    startPoolLeak(service, db, poolSize);
  },
};

const name = env("SERVICE");
const start = ROLES[name];
if (!start) throw new Error(`unknown SERVICE: ${name}`);

const service = createService({
  service: name,
  version: process.env.VERSION,
  logFile: process.env.LOG_FILE,
  actionToken: process.env.ACTION_TOKEN,
});
await start(service);
await service.app.listen({ host: "0.0.0.0", port: Number(process.env.PORT ?? 8080) });

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => void service.app.close().then(() => process.exit(0)));
}
