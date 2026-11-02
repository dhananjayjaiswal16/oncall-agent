import { setTimeout as sleep } from "node:timers/promises";
import type { Service } from "./base.js";

export function addInventoryRoutes({ app, faults }: Service, slowMs = 3000): void {
  app.get<{ Params: { sku: string } }>("/stock/:sku", async (request) => {
    if (faults.has("dependency-timeout")) {
      request.log.warn({ delayMs: slowMs }, "stock lookup is waiting on the warehouse provider");
      await sleep(slowMs);
    }
    return { sku: request.params.sku, available: 42 };
  });
}
