import type { MessageEvent } from "@nestjs/common";
import { interval, map, materialize, merge, takeWhile, dematerialize, type Observable } from "rxjs";

/** Proxies drop connections that stay silent. */
const HEARTBEAT_MS = 15_000;

/** Snapshots as server-sent events, with a heartbeat that ends when they do. */
export function eventStream(snapshots: Observable<unknown>): Observable<MessageEvent> {
  const events = snapshots.pipe(
    map((data): MessageEvent => ({ type: "snapshot", data: data as object })),
  );
  const heartbeat = interval(HEARTBEAT_MS).pipe(
    map((): MessageEvent => ({ type: "ping", data: "" })),
  );
  return merge(events.pipe(materialize()), heartbeat.pipe(materialize())).pipe(
    takeWhile((notification) => notification.kind === "N", true),
    dematerialize(),
  );
}
