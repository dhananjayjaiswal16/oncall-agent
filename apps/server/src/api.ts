import { setTimeout as sleep } from "node:timers/promises";
import { NestFactory } from "@nestjs/core";
import { FastifyAdapter } from "@nestjs/platform-fastify";
import { Queue } from "bullmq";
import { AppModule } from "./app.js";
import { postgres } from "./db.js";
import { connection, jobOptions, QUEUE, required, settleMs } from "./queue.js";
import { Store } from "./store.js";

const onError = (error: Error) => console.error(`connection problem: ${error.message}`);

const db = postgres(required("DATABASE_URL"), onError);
const store = new Store(db);
await store.migrate();

const queue = new Queue(QUEUE, { connection: connection(required("REDIS_URL")) });
queue.on("error", onError);

const app = await NestFactory.create(
  AppModule.register({
    store,
    onError,
    // Redis commands wait while it is down, so the webhook must not wait with them.
    enqueue: (id) =>
      Promise.race([
        queue.add("investigate", { id }, jobOptions(id, settleMs())),
        sleep(2000).then(() => Promise.reject(new Error("the queue did not answer"))),
      ]),
  }),
  new FastifyAdapter(),
  { logger: ["error", "warn"] },
);
await app.listen(Number(process.env.PORT ?? 8080), "0.0.0.0");
console.log("api ready");

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    await app.close();
    await queue.close().catch(onError);
    await db.end();
    process.exit(0);
  });
}
