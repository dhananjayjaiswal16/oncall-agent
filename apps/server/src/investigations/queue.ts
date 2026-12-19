import { BullJobs } from "../jobs/bull-jobs.js";

export const QUEUE_NAME = "investigations";
export const MAX_TRIES = 3;

export interface InvestigationQueue {
  enqueue(incidentId: number, delayMs?: number): Promise<void>;
}

export class BullInvestigationQueue implements InvestigationQueue {
  private readonly jobs: BullJobs;

  constructor(
    redisUrl: string,
    /** How long a new incident waits, so that related alerts can join it first. */
    private readonly settleMs: number,
    onError: (error: Error) => void,
  ) {
    this.jobs = new BullJobs(QUEUE_NAME, redisUrl, onError);
  }

  enqueue(incidentId: number, delayMs = this.settleMs): Promise<void> {
    return this.jobs.add(
      "investigate",
      { id: incidentId },
      {
        // One job per incident: adding it again while it waits or runs does nothing.
        jobId: `incident-${incidentId}`,
        delay: delayMs,
        attempts: MAX_TRIES,
        backoff: { type: "fixed", delay: 30_000 },
      },
    );
  }

  close(): Promise<void> {
    return this.jobs.close();
  }
}
