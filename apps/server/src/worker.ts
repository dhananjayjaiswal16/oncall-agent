import { setup } from "@oncall/agent/setup";
import { Queue, Worker } from "bullmq";
import { postgres } from "./db.js";
import { processIncident } from "./process.js";
import { connection, jobOptions, MAX_ATTEMPTS, QUEUE, required, settleMs } from "./queue.js";
import { Store } from "./store.js";

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
const onError = (error: Error) => log(`connection problem: ${error.message}`);

const { model, modelName, budget, tools } = setup();
await budget.verify();
const db = postgres(required("DATABASE_URL"), onError);
const store = new Store(db);
await store.migrate();

const redis = connection(required("REDIS_URL"));
const queue = new Queue(QUEUE, { connection: redis });
queue.on("error", onError);

const worker = new Worker<{ id: number }>(
  QUEUE,
  async (job) => {
    log(`incident ${job.data.id}: starting`);
    await processIncident({ store, model, tools, maxAttempts: MAX_ATTEMPTS }, job.data.id);
    const incident = await store.get(job.data.id);
    log(`incident ${job.data.id}: ${incident?.status}`);
  },
  // One at a time, to stay within the model's requests per minute, and only so many an hour,
  // so that a noisy alert cannot use up the day's quota at once.
  {
    connection: redis,
    concurrency: 1,
    limiter: {
      max: Number(process.env.MAX_INVESTIGATIONS_PER_HOUR) || 6,
      duration: 3_600_000,
    },
  },
);
worker.on("error", onError);
worker.on("failed", (job, error) => log(`incident ${job?.data.id}: ${error.message}`));

/** The database is the record; this re-queues anything the queue has lost. */
async function reconcile() {
  try {
    for (const id of await store.pending(settleMs())) {
      await queue.add("investigate", { id }, jobOptions(id, 0));
    }
  } catch (error) {
    onError(error as Error);
  }
}
await reconcile();
const timer = setInterval(() => void reconcile(), 60_000);

log(`worker ready: ${modelName}, ${await budget.remaining()} requests left today`);

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    clearInterval(timer);
    // Finish the investigation in hand: starting it again would spend the same requests twice.
    await worker.close();
    await queue.close();
    await db.end();
    process.exit(0);
  });
}
