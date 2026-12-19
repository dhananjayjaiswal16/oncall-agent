import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { BullActionQueue } from "./actions/action-queue.js";
import { ActionStore } from "./actions/action-store.js";
import { ApiModule } from "./api.module.js";
import { Sessions } from "./auth/sessions.js";
import { loadApiConfig } from "./config.js";
import { postgresListen } from "./database/listen.js";
import { migrate } from "./database/migrations.js";
import { postgres } from "./database/postgres.js";
import { BullInvestigationQueue } from "./investigations/queue.js";
import { ChangeFeed } from "./live/change-feed.js";
import { onShutdown } from "./shutdown.js";

const EXPIRE_EVERY_MS = 15_000;

const config = loadApiConfig(process.env);
const onError = (error: Error) => console.error(error.message);

const sessions = new Sessions(config.operatorPassword);

const db = postgres(config.databaseUrl, onError);
await migrate(db);
const queue = new BullInvestigationQueue(config.redisUrl, config.settleMs, onError);

const actionQueue = new BullActionQueue(config.redisUrl, onError);
const feed = new ChangeFeed(postgresListen(config.databaseUrl), onError);
await feed.start();

const app = await NestFactory.create(
  ApiModule.register({ db, queue, actionQueue, feed, sessions, onError }),
  // Live views never end by themselves, and must not hold up a shutdown.
  new FastifyAdapter({ forceCloseConnections: true }),
  { logger: ["error", "warn"] },
);
await app.listen(config.port, "0.0.0.0");
const actions = new ActionStore(db);
const expiry = setInterval(() => void actions.expire().catch(onError), EXPIRE_EVERY_MS);
console.log("api ready");

onShutdown(async () => {
  clearInterval(expiry);
  await feed.close().catch(onError);
  await app.close();
  await queue.close().catch(onError);
  await actionQueue.close().catch(onError);
  await db.end();
});
