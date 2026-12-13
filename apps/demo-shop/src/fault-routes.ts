import type { FastifyInstance } from "fastify";
import { isFaultName, type FaultName, type FaultState } from "./faults.js";

export function addFaultRoutes(
  app: FastifyInstance,
  faults: FaultState,
  onEnable: ReadonlyMap<FaultName, () => void>,
): void {
  app.get("/admin/faults", async () => ({ active: faults.list() }));

  app.post<{ Params: { name: string } }>("/admin/faults/:name", async (request, reply) => {
    const { name } = request.params;
    if (!isFaultName(name) || !faults.enable(name)) {
      return reply.code(404).send({ error: "unknown fault for this service" });
    }
    onEnable.get(name)?.();
    return { active: faults.list() };
  });

  app.delete<{ Params: { name: string } }>("/admin/faults/:name", async (request, reply) => {
    const { name } = request.params;
    if (!isFaultName(name)) return reply.code(404).send({ error: "unknown fault" });
    faults.disable(name);
    return { active: faults.list() };
  });
}
