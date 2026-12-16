import pg from "pg";
import { CHANGE_CHANNEL, type Listen } from "../live/change-feed.js";

/** A connection that only listens would never notice that it had silently gone dead. */
const CHECK_EVERY_MS = 30_000;
const TIMEOUT_MS = 5000;

/** LISTEN needs a connection of its own: a pooled one would be handed to someone else. */
export function postgresListen(url: string): Listen {
  return async (onPayload, onLost) => {
    const client = new pg.Client({
      connectionString: url,
      connectionTimeoutMillis: TIMEOUT_MS,
      query_timeout: TIMEOUT_MS,
      keepAlive: true,
    });
    let open = false;
    let stopChecking = () => {};
    const lost = (error: Error) => {
      if (!open) return;
      open = false;
      stopChecking();
      void client.end().catch(() => undefined);
      onLost(error);
    };
    client.on("error", lost);
    client.on("end", () => lost(new Error("the change subscription was closed")));
    client.on("notification", ({ payload }) => payload && onPayload(payload));
    try {
      await client.connect();
      await client.query(`LISTEN ${CHANGE_CHANNEL}`);
    } catch (error) {
      await client.end().catch(() => undefined);
      throw error;
    }
    open = true;
    const check = setInterval(() => void client.query("SELECT 1").catch(lost), CHECK_EVERY_MS);
    stopChecking = () => clearInterval(check);
    return {
      close: async () => {
        open = false;
        stopChecking();
        await client.end();
      },
    };
  };
}
