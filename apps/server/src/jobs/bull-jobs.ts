import { setTimeout as sleep } from "node:timers/promises";
import { Queue, type JobsOptions } from "bullmq";

const ENQUEUE_TIMEOUT_MS = 2000;

/** Adding jobs to a BullMQ queue, without making the caller wait while Redis is away. */
export class BullJobs {
  private readonly queue: Queue;

  constructor(name: string, redisUrl: string, onError: (error: Error) => void) {
    this.queue = new Queue(name, { connection: { url: redisUrl } });
    this.queue.on("error", onError);
  }

  async add(name: string, data: { id: number }, options: JobsOptions): Promise<void> {
    const added = this.queue.add(name, data, {
      removeOnComplete: true,
      removeOnFail: true,
      ...options,
    });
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
