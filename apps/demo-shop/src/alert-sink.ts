import type { Service } from "./base.js";

export function addAlertSinkRoutes({ app }: Service): void {
  const received: unknown[] = [];
  app.post("/alerts", async (request) => {
    received.push(request.body);
    received.splice(0, received.length - 50);
    request.log.info({ alert: request.body }, "alert received");
    return { ok: true };
  });
  app.get("/alerts", async () => received);
}
