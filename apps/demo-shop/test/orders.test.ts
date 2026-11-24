import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createService } from "../src/base.js";
import { addInventoryRoutes } from "../src/inventory.js";
import { addOrderRoutes, type Db } from "../src/orders.js";

process.env.LOG_LEVEL = "silent";

const db: Db = {
  query: async () => undefined,
  connect: async () => ({ query: async () => undefined, release: () => undefined }),
  totalCount: 0,
  idleCount: 0,
  waitingCount: 0,
};

const inventory = createService({ service: "inventory" });
addInventoryRoutes(inventory, 200);
const orders = createService({ service: "orders" });

beforeAll(async () => {
  const inventoryUrl = await inventory.app.listen({ port: 0 });
  addOrderRoutes(orders, { db, inventoryUrl, poolSize: 5, timeoutMs: 50 });
});

afterAll(async () => {
  await Promise.all([orders.app.close(), inventory.app.close()]);
});

const order = (quantity: number) =>
  orders.app.inject({ method: "POST", url: "/orders", payload: { sku: "A", quantity } });

describe("orders", () => {
  it("saves a valid order", async () => {
    expect((await order(2)).statusCode).toBe(201);
  });

  it("rejects an invalid quantity", async () => {
    expect((await order(0)).statusCode).toBe(400);
  });

  it("fails bulk orders only, after a bad deploy", async () => {
    orders.faults.enable("bad-deploy");
    expect((await order(2)).statusCode).toBe(500);
    expect((await order(1)).statusCode).toBe(201);
    orders.faults.disable("bad-deploy");
  });

  it("returns 502 when inventory is too slow", async () => {
    inventory.faults.enable("dependency-timeout");
    expect((await order(1)).statusCode).toBe(502);
    inventory.faults.disable("dependency-timeout");
  });

  it("records the latency of a dependency even when the caller gives up", async () => {
    inventory.faults.enable("dependency-timeout");
    await order(1);
    await new Promise((resolve) => setTimeout(resolve, 100));
    inventory.faults.disable("dependency-timeout");
    const metrics = await inventory.app.inject({ url: "/metrics" });
    expect(metrics.body).toContain('status="499"');
  });

  it("counts requests in its metrics", async () => {
    const metrics = await orders.app.inject({ url: "/metrics" });
    expect(metrics.body).toContain('http_requests_total{route="/orders",status="201"');
  });
});
