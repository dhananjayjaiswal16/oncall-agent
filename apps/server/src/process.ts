import { setTimeout as sleep } from "node:timers/promises";
import { AgentGaveUp, QuotaExhausted, RequestRejected } from "@oncall/agent/errors";
import { investigate } from "@oncall/agent/investigate";
import type { Model } from "@oncall/agent/model";
import type { Tool } from "@oncall/agent/tools";
import type { Store } from "./store.js";

export interface Deps {
  store: Store;
  model: Model;
  tools: Tool[];
  maxAttempts: number;
  saveRetryMs?: number;
}

/** Investigates one incident. Throws only when trying again later could help. */
export async function processIncident(
  { store, model, tools, maxAttempts, saveRetryMs = 2000 }: Deps,
  id: number,
): Promise<void> {
  const claimed = await store.claim(id, maxAttempts);
  if (!claimed) return;
  const { attempt, alerts } = claimed;

  try {
    const result = await investigate(model, tools, JSON.stringify(alerts).slice(0, 4000), (step) =>
      store.addStep(id, attempt, step),
    );
    // The report has been paid for, so a passing database problem must not throw it away.
    for (let save = 1; ; save++) {
      try {
        await store.complete(id, attempt, result);
        break;
      } catch (error) {
        if (save >= 5) throw error;
        await sleep(saveRetryMs * save);
      }
    }
  } catch (error) {
    // Asking again would only spend more requests.
    const final = [AgentGaveUp, QuotaExhausted, RequestRejected].some(
      (kind) => error instanceof kind,
    );
    if (!final && attempt < maxAttempts) throw error;
    await store.fail(id, attempt, (error as Error).message);
  }
}
