import { BullJobs } from "../jobs/bull-jobs.js";

export const ACTION_QUEUE_NAME = "actions";

export interface ActionQueue {
  enqueue(actionId: number): Promise<void>;
}

export class BullActionQueue implements ActionQueue {
  private readonly jobs: BullJobs;

  constructor(redisUrl: string, onError: (error: Error) => void) {
    this.jobs = new BullJobs(ACTION_QUEUE_NAME, redisUrl, onError);
  }

  enqueue(actionId: number): Promise<void> {
    // One try only: an action that may have happened must not happen again by itself.
    return this.jobs.add("act", { id: actionId }, { jobId: `action-${actionId}`, attempts: 1 });
  }

  close(): Promise<void> {
    return this.jobs.close();
  }
}
