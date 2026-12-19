import { Worker } from "bullmq";
import { ACTION_QUEUE_NAME, BullActionQueue } from "./actions/action-queue.js";
import { ActionStore } from "./actions/action-store.js";
import { runAction } from "./actions/run-action.js";
import { HttpShopControl } from "./actions/shop-control.js";
import { loadRunnerConfig } from "./config.js";
import { migrate } from "./database/migrations.js";
import { postgres } from "./database/postgres.js";
import { onShutdown } from "./shutdown.js";

const SWEEP_EVERY_MS = 15_000;

const log = (message: string) => console.log(`${new Date().toISOString()} ${message}`);
const onError = (error: Error) => log(error.message);

const config = loadRunnerConfig(process.env);
const db = postgres(config.databaseUrl, onError);
await migrate(db);
const store = new ActionStore(db);
const control = new HttpShopControl({ urls: config.shopUrls, token: config.actionToken });
const queue = new BullActionQueue(config.redisUrl, onError);

const worker = new Worker<{ id: number }>(
  ACTION_QUEUE_NAME,
  async ({ data: { id } }) => {
    log(`action ${id}: starting`);
    await runAction({ store, control }, id);
    log(`action ${id}: done`);
  },
  { connection: { url: config.redisUrl }, concurrency: 1 },
);
worker.on("error", onError);
worker.on("failed", (job, error) => log(`action ${job?.data.id}: ${error.message}`));

const sweep = async () => {
  try {
    for (const id of await store.sweep()) await queue.enqueue(id);
  } catch (error) {
    log(`could not look for waiting actions: ${(error as Error).message}`);
  }
};
await sweep();
const timer = setInterval(() => void sweep(), SWEEP_EVERY_MS);
log("runner ready");

onShutdown(async () => {
  clearInterval(timer);
  await worker.close();
  await queue.close();
  await db.end();
});
