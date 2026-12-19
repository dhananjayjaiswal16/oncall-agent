import { Registry, collectDefaultMetrics } from "@prometheus-io/client";
import Fastify, { LogController, type FastifyInstance } from "fastify";
import { addControlRoutes } from "./control-routes.js";
import { carryOver } from "./fault-memory.js";
import { addFaultRoutes } from "./fault-routes.js";
import { FaultState, type FaultName } from "./faults.js";
import { instrumentRequests } from "./metrics.js";

export interface Service {
  app: FastifyInstance;
  faults: FaultState;
  registry: Registry;
  version: string;
  /** What else happens when a fault is switched on, such as the log line a deployment leaves. */
  whenEnabled: (name: FaultName, effect: () => void) => void;
  /** What else happens when an operator's action ends a fault. */
  whenCured: (name: FaultName, effect: () => void) => void;
}

export interface BaseOptions {
  service: string;
  version?: string;
  logFile?: string;
  actionToken?: string;
  /** Ends the process, which Docker then starts again. */
  exit?: () => void;
}

/** Long enough for the reply to leave before the process does. */
const RESTART_DELAY_MS = 200;

const INTERNAL_ROUTES = new Set([
  "/health",
  "/metrics",
  "/admin/faults",
  "/admin/faults/:name",
  "/admin/actions/:remedy",
]);

export function createService({
  service,
  version = "1.0.0",
  logFile,
  actionToken,
  exit = () => process.exit(1),
}: BaseOptions): Service {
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
  instrumentRequests(app, registry, INTERNAL_ROUTES);

  app.get("/health", async () => ({ status: "ok", service, version }));
  app.get("/metrics", async (_request, reply) => {
    reply.type(registry.contentType);
    return registry.metrics();
  });
  const effects = new Map<FaultName, () => void>();
  addFaultRoutes(app, faults, effects);

  const remember = carryOver(faults, logFile && `${logFile}.faults`);
  const cures = new Map<FaultName, () => void>();
  addControlRoutes(app, faults, {
    token: actionToken,
    onCured: cures,
    restart: () => {
      remember();
      setTimeout(exit, RESTART_DELAY_MS);
    },
  });

  return {
    app,
    faults,
    registry,
    version,
    whenEnabled: (name, effect) => void effects.set(name, effect),
    whenCured: (name, effect) => void cures.set(name, effect),
  };
}
