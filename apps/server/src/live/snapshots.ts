import {
  auditTime,
  concatMap,
  defer,
  distinctUntilChanged,
  EMPTY,
  filter,
  map,
  retry,
  startWith,
  timer,
  type Observable,
} from "rxjs";
import type { Change } from "./change-feed.js";

/** Changes that arrive together are answered with one read. */
const COALESCE_MS = 100;
const RETRY_MS = 1000;
const MAX_RETRY_MS = 15_000;

export interface SnapshotSource<T> {
  changes: Observable<Change>;
  concerns: (change: Change) => boolean;
  read: () => Promise<T>;
  onError: (error: Error) => void;
}

/**
 * The current state now, and again whenever it changes. Every message is complete, so a viewer
 * that connects late or reconnects has nothing to catch up on.
 */
export function snapshots<T>({ changes, concerns, read, onError }: SnapshotSource<T>) {
  return defer(() => {
    // One read at a time, and at most one more after it however many changes arrived meanwhile.
    let seen = 0;
    let covered = 0;
    const readLatest = defer(() => {
      covered = seen;
      return read();
    }).pipe(
      // No further change may come, so a failed read has to be tried again here.
      retry({
        delay: (error: Error, tries) => {
          onError(error);
          return timer(Math.min(RETRY_MS * tries, MAX_RETRY_MS));
        },
      }),
    );

    return changes.pipe(
      filter(concerns),
      startWith("all" as const),
      auditTime(COALESCE_MS),
      map(() => ++seen),
      concatMap((change) => (change > covered ? readLatest : EMPTY)),
      distinctUntilChanged((a, b) => JSON.stringify(a) === JSON.stringify(b)),
    );
  });
}
