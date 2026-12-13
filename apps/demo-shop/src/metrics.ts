import { Counter, Histogram, type Registry } from "@prometheus-io/client";
import type { FastifyInstance } from "fastify";

export function instrumentRequests(
  app: FastifyInstance,
  registry: Registry,
  internal: ReadonlySet<string>,
): void {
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
}
