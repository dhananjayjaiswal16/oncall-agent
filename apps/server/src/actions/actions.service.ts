import type { Proposal } from "./action.js";
import type { ActionQueue } from "./action-queue.js";
import type { ActionStore } from "./action-store.js";

export class ActionsService {
  constructor(
    private readonly store: ActionStore,
    private readonly queue: ActionQueue,
    private readonly onError: (error: Error) => void,
  ) {}

  /** Saves the approval first; queueing is best effort, as the runner picks up what is missed. */
  async approve(incidentId: number, seen: Proposal) {
    const action = await this.store.approve(incidentId, seen);
    if (action) await this.queue.enqueue(action.id).catch(this.onError);
    return action;
  }
}
