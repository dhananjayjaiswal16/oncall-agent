import type { Service } from "./base.js";

export function addGatewayRoutes({ app }: Service, ordersUrl: string, timeoutMs = 4000): void {
  app.post("/checkout", async (request, reply) => {
    try {
      const response = await fetch(`${ordersUrl}/orders`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(request.body),
        signal: AbortSignal.timeout(timeoutMs),
      });
      return reply.code(response.status).send(await response.json());
    } catch (error) {
      request.log.error({ err: String(error) }, "orders request failed");
      return reply.code(502).send({ error: "orders unavailable" });
    }
  });
}
