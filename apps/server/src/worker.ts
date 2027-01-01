import { loadAgentSettings } from "@oncall/agent/config";
import { Worker } from "bullmq";
import { loadWorkerConfig } from "./config.js";
import { ConnectStore } from "./connect/connect-store.js";
import { migrate } from "./database/migrations.js";
import { postgres } from "./database/postgres.js";
import { Attempts } from "./incidents/attempts.js";
import { IncidentQueries } from "./incidents/incident-queries.js";
import { investigators } from "./investigations/investigator.js";
import { BullInvestigationQueue, MAX_TRIES, QUEUE_NAME } from "./investigations/queue.js";
import { reconcile } from "./investigations/reconcile.js";
import { runInvestigation } from "./investigations/run-investigation.js";
import { onShutdown } from "./shutdown.js";

const RECONCILE_EVERY_MS = 60_000;

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
const onError = (error: Error) => log(error.message);

const config = loadWorkerConfig(process.env);
const settings = loadAgentSettings(process.env);
const db = postgres(config.databaseUrl, onError);
await migrate(db);
const { prepare, budget } = investigators({
  settings,
  store: new ConnectStore(db),
  envKey: process.env.GEMINI_API_KEY || undefined,
  dockerUrl: process.env.DOCKER_PROXY_URL || undefined,
});
await budget.verify();
const attempts = new Attempts(db);
const queries = new IncidentQueries(db);
const queue = new BullInvestigationQueue(config.redisUrl, config.settleMs, onError);

const worker = new Worker<{ id: number }>(
  QUEUE_NAME,
  async ({ data: { id } }) => {
    log(`incident ${id}: starting`);
    await runInvestigation({ attempts, prepare, maxTries: MAX_TRIES }, id);
    log(`incident ${id}: ${(await queries.get(id))?.status}`);
  },
  // One at a time, to stay within the model's requests per minute, and only so many an hour,
  // so that a noisy alert cannot use up the day's quota at once.
  {
    connection: { url: config.redisUrl },
    concurrency: 1,
    limiter: { max: config.investigationsPerHour, duration: 3_600_000 },
  },
);
worker.on("error", onError);
worker.on("failed", (job, error) => log(`incident ${job?.data.id}: ${error.message}`));

const requeue = () =>
  reconcile(attempts, queue, config.settleMs).catch((error: Error) =>
    log(`could not re-queue incidents: ${error.message}`),
  );
await requeue();
const timer = setInterval(() => void requeue(), RECONCILE_EVERY_MS);

log(`worker ready: ${settings.model}, ${await budget.remaining()} requests left today`);

onShutdown(async () => {
  clearInterval(timer);
  // Finish the investigation in hand: starting it again would spend the same requests twice.
  await worker.close();
  await queue.close();
  await db.end();
});
