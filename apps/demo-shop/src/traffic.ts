import { setTimeout as sleep } from "node:timers/promises";

/** Steady fake checkouts, so that faults show up in metrics and logs. */
export async function runTraffic(gatewayUrl: string, everyMs: () => number): Promise<never> {
  for (let i = 0; ; i++) {
    void fetch(`${gatewayUrl}/checkout`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ sku: `SKU-${i % 20}`, quantity: (i % 3) + 1 }),
      signal: AbortSignal.timeout(6000),
    })
      .then((response) => response.arrayBuffer())
      // A reset or timeout while sending or reading must not stop the generator.
      .catch(() => undefined);
    await sleep(everyMs());
  }
}
