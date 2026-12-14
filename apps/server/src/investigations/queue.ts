import { setTimeout as sleep } from "node:timers/promises";
import { Queue } from "bullmq";

export const QUEUE_NAME = "investigations";
export const MAX_TRIES = 3;
const ENQUEUE_TIMEOUT_MS = 2000;

export interface InvestigationQueue {
  enqueue(incidentId: number, delayMs?: number): Promise<void>;
}

export class BullInvestigationQueue implements InvestigationQueue {
  private readonly queue: Queue;

  constructor(
    redisUrl: string,
    /** How long a new incident waits, so that related alerts can join it first. */
    private readonly settleMs: number,
    onError: (error: Error) => void,
  ) {
    this.queue = new Queue(QUEUE_NAME, { connection: { url: redisUrl } });
    this.queue.on("error", onError);
  }

  async enqueue(incidentId: number, delayMs = this.settleMs): Promise<void> {
    const added = this.queue.add(
      "investigate",
      { id: incidentId },
      {
        // One job per incident: adding it again while it waits or runs does nothing.
        jobId: `incident-${incidentId}`,
        delay: delayMs,
        attempts: MAX_TRIES,
        backoff: { type: "fixed", delay: 30_000 },
        removeOnComplete: true,
        removeOnFail: true,
      },
    );
    // Redis commands wait while it is down, so callers must not wait with them.
    const timeout = new AbortController();
    try {
      await Promise.race([
        added,
        sleep(ENQUEUE_TIMEOUT_MS, undefined, { signal: timeout.signal }).then(() => {
          throw new Error("the queue did not answer");
        }),
      ]);
    } finally {
      timeout.abort();
    }
  }

  close(): Promise<void> {
    return this.queue.close();
  }
}
