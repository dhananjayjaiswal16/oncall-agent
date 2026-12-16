import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { loadApiConfig } from "./config.js";
import { postgresListen } from "./database/listen.js";
import { migrate } from "./database/migrations.js";
import { postgres } from "./database/postgres.js";
import { IncidentsModule } from "./incidents/incidents.module.js";
import { BullInvestigationQueue } from "./investigations/queue.js";
import { ChangeFeed } from "./live/change-feed.js";
import { onShutdown } from "./shutdown.js";

const config = loadApiConfig(process.env);
const onError = (error: Error) => console.error(error.message);

const db = postgres(config.databaseUrl, onError);
await migrate(db);
const queue = new BullInvestigationQueue(config.redisUrl, config.settleMs, onError);

const feed = new ChangeFeed(postgresListen(config.databaseUrl), onError);
await feed.start();

const app = await NestFactory.create(
  IncidentsModule.register({ db, queue, feed, onError }),
  // Live views never end by themselves, and must not hold up a shutdown.
  new FastifyAdapter({ forceCloseConnections: true }),
  { logger: ["error", "warn"] },
);
await app.listen(config.port, "0.0.0.0");
console.log("api ready");

onShutdown(async () => {
  await feed.close().catch(onError);
  await app.close();
  await queue.close().catch(onError);
  await db.end();
});
