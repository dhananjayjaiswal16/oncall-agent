import type { Attempts } from "../incidents/attempts.js";
import type { InvestigationQueue } from "./queue.js";

/** The database is the record; this re-queues anything the queue has lost. */
export async function reconcile(
  attempts: Attempts,
  queue: InvestigationQueue,
  settleMs: number,
): Promise<void> {
  for (const id of await attempts.pending(settleMs)) await queue.enqueue(id, 0);
}
