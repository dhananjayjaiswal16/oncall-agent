import { createHash, timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { isRemedy, type FaultName, type FaultState, type Remedy } from "./faults.js";

export interface ControlOptions {
  /** Who knows it may act on the service. Without one, nobody may. */
  token: string | undefined;
  restart: () => void;
  onCured: ReadonlyMap<FaultName, () => void>;
}

const NOTHING_TO_DO: Record<Exclude<Remedy, "restart">, string> = {
  rollback: "there is no newer release to roll back",
  revert_config: "there is no configuration change to revert",
};

const digest = (text: string) => createHash("sha256").update(text).digest();

export function addControlRoutes(
  app: FastifyInstance,
  faults: FaultState,
  { token, restart, onCured }: ControlOptions,
): void {
  app.post<{ Params: { remedy: string } }>("/admin/actions/:remedy", async (request, reply) => {
    const given = request.headers.authorization ?? "";
    if (!token || !timingSafeEqual(digest(given), digest(`Bearer ${token}`))) {
      return reply.code(401).send({ error: "not allowed" });
    }
    const { remedy } = request.params;
    if (!isRemedy(remedy)) return reply.code(404).send({ error: "unknown action" });

    const cured = faults.apply(remedy);
    for (const name of cured) onCured.get(name)?.();
    request.log.warn({ action: remedy }, "operator action");

    if (remedy === "restart") {
      restart();
      return { changed: true, detail: "restarted" };
    }
    return cured.length
      ? { changed: true, detail: "done" }
      : { changed: false, detail: NOTHING_TO_DO[remedy] };
  });
}
