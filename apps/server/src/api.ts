import { existsSync } from "node:fs";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { BullActionQueue } from "./actions/action-queue.js";
import { ActionStore } from "./actions/action-store.js";
import { ApiModule } from "./api.module.js";
import { Sessions } from "./auth/sessions.js";
import { loadApiConfig } from "./config.js";
import { ConnectStore } from "./connect/connect-store.js";
import { MAX_UPLOAD_CHARS } from "./connect/connect.controller.js";
import { ConnectService } from "./connect/connect.service.js";
import { postgresListen } from "./database/listen.js";
import { migrate } from "./database/migrations.js";
import { postgres } from "./database/postgres.js";
import { DemoStore } from "./demo/demo-store.js";
import { DemoService } from "./demo/demo.service.js";
import { HttpShopFaults } from "./demo/shop-faults.js";
import { AlertIntake } from "./incidents/alert-intake.js";
import { BullInvestigationQueue } from "./investigations/queue.js";
import { ChangeFeed } from "./live/change-feed.js";
import { onShutdown } from "./shutdown.js";

const SWEEP_EVERY_MS = 15_000;

const config = loadApiConfig(process.env);
const onError = (error: Error) => console.error(error.message);

const sessions = new Sessions(config.operatorPassword);

const db = postgres(config.databaseUrl, onError);
await migrate(db);
const queue = new BullInvestigationQueue(config.redisUrl, config.settleMs, onError);

const actionQueue = new BullActionQueue(config.redisUrl, onError);
const feed = new ChangeFeed(postgresListen(config.databaseUrl), onError);
await feed.start();

const demo =
  config.demoShop && new DemoService(new DemoStore(db), new HttpShopFaults(config.demoShop));

const connect =
  config.connect &&
  new ConnectService(
    new ConnectStore(db),
    sessions,
    new AlertIntake(db),
    queue,
    { ...config.connect, inContainer: existsSync("/.dockerenv") },
    onError,
  );
await connect?.restorePassword();

const app = await NestFactory.create(
  ApiModule.register({ db, queue, actionQueue, feed, sessions, demo, connect, onError }),
  // Live views never end by themselves, and must not hold up a shutdown.
  new FastifyAdapter({
    forceCloseConnections: true,
    // An uploaded log, which grows when written as JSON.
    ...(connect ? { bodyLimit: MAX_UPLOAD_CHARS * 3 } : {}),
  }),
  { logger: ["error", "warn"] },
);
await app.listen(config.port, "0.0.0.0");
const actions = new ActionStore(db);
const sweep = setInterval(() => {
  void actions.expire().catch(onError);
  void demo?.clearDue().catch(onError);
}, SWEEP_EVERY_MS);
console.log("api ready");

onShutdown(async () => {
  clearInterval(sweep);
  await feed.close().catch(onError);
  await app.close();
  await queue.close().catch(onError);
  await actionQueue.close().catch(onError);
  await db.end();
});
