import Fastify, { LogController, type FastifyInstance } from "fastify";
import { Counter, Histogram, Registry, collectDefaultMetrics } from "@prometheus-io/client";
import { FaultState, isFaultName } from "./faults.js";

/** The address a bad configuration change points orders at. Nothing listens on that port. */
export const WRONG_INVENTORY_URL = "http://inventory:8081";

export interface Service {
  app: FastifyInstance;
  faults: FaultState;
  registry: Registry;
}

export interface BaseOptions {
  service: string;
  version?: string;
  logFile?: string;
}

/** Health, metrics, structured logs and fault switches shared by every shop service. */
export function createService({ service, version = "1.0.0", logFile }: BaseOptions): Service {
  const app = Fastify({
    logger: {
      level: process.env.LOG_LEVEL ?? "info",
      base: { service, version },
      ...(logFile ? { file: logFile } : {}),
    },
    logController: new LogController({ disableRequestLogging: true }),
    // Do not let a connection left open by a caller hold up shutdown.
    forceCloseConnections: true,
  });
  const faults = new FaultState(service);
  const registry = new Registry();
  registry.setDefaultLabels({ service });
  collectDefaultMetrics({ register: registry });

  const requests = new Counter({
    name: "http_requests_total",
    help: "HTTP requests handled",
    labelNames: ["route", "status"],
    registers: [registry],
  });
  const duration = new Histogram({
    name: "http_request_duration_seconds",
    help: "HTTP request duration",
    labelNames: ["route"],
    buckets: [0.025, 0.05, 0.1, 0.25, 0.5, 1, 2, 5],
    registers: [registry],
  });

  const internal = new Set(["/health", "/metrics", "/admin/faults", "/admin/faults/:name"]);

  // A caller that gives up never gets a response, but the time it waited still counts.
  app.addHook("onRequest", async (request, reply) => {
    const route = request.routeOptions.url ?? "unknown";
    if (internal.has(route)) return;
    const started = performance.now();
    reply.raw.once("close", () => {
      if (reply.raw.writableFinished) return;
      const ms = performance.now() - started;
      requests.inc({ route, status: "499" });
      duration.observe({ route }, ms / 1000);
      request.log.warn({ route, ms: Math.round(ms) }, "caller gave up before the response");
    });
  });

  app.addHook("onResponse", async (request, reply) => {
    const route = request.routeOptions.url ?? "unknown";
    if (internal.has(route) || (reply.raw.destroyed && !reply.raw.writableFinished)) return;
    requests.inc({ route, status: String(reply.statusCode) });
    duration.observe({ route }, reply.elapsedTime / 1000);
    const entry = { route, status: reply.statusCode, ms: Math.round(reply.elapsedTime) };
    if (reply.statusCode >= 500) request.log.error(entry, "request failed");
    else request.log.info(entry, "request completed");
  });

  app.get("/health", async () => ({ status: "ok", service, version }));
  app.get("/metrics", async (_request, reply) => {
    reply.type(registry.contentType);
    return registry.metrics();
  });

  app.get("/admin/faults", async () => ({ active: faults.list() }));
  app.post<{ Params: { name: string } }>("/admin/faults/:name", async (request, reply) => {
    const { name } = request.params;
    if (!isFaultName(name) || !faults.enable(name)) {
      return reply.code(404).send({ error: "unknown fault for this service" });
    }
    if (name === "bad-config") {
      app.log.info(
        { event: "config_change", key: "INVENTORY_URL", value: WRONG_INVENTORY_URL },
        "configuration reloaded",
      );
    }
    if (name === "bad-deploy") {
      app.log.info(
        { event: "deployment", release: "1.1.0", previous: version, change: "new bulk discount" },
        "release deployed",
      );
    }
    return { active: faults.list() };
  });
  app.delete<{ Params: { name: string } }>("/admin/faults/:name", async (request, reply) => {
    const { name } = request.params;
    if (!isFaultName(name)) return reply.code(404).send({ error: "unknown fault" });
    faults.disable(name);
    return { active: faults.list() };
  });

  return { app, faults, registry };
}
