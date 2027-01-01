import type { InvestigationQueue } from "../investigations/queue.js";
import type { Change, ChangeFeed } from "../live/change-feed.js";
import { SharedStreams } from "../live/shared-streams.js";
import { snapshots } from "../live/snapshots.js";
import type { AlertIntake } from "./alert-intake.js";
import type { IncomingAlert } from "./alertmanager.js";
import type { Rating, Source } from "./incident.js";
import type { IncidentQueries } from "./incident-queries.js";
import type { Ratings } from "./ratings.js";

export class IncidentsService {
  private readonly watchers = new SharedStreams<unknown>();

  constructor(
    private readonly intake: AlertIntake,
    private readonly queries: IncidentQueries,
    private readonly ratings: Ratings,
    private readonly queue: InvestigationQueue,
    private readonly feed: ChangeFeed,
    private readonly onError: (error: Error) => void,
  ) {}

  /** Saves the alerts first; queueing is best effort, as the worker re-queues what is missed. */
  async receive(alerts: IncomingAlert[], source: Source = "demo"): Promise<number[]> {
    const ids = await this.intake.ingest(alerts, source);
    for (const id of ids) await this.queue.enqueue(id).catch(this.onError);
    return ids;
  }

  list() {
    return this.queries.list();
  }

  get(id: number) {
    return this.queries.get(id);
  }

  rate(id: number, attempt: number, rating: Rating) {
    return this.ratings.rate(id, attempt, rating);
  }

  watchList() {
    return this.watchers.get("list", () =>
      this.snapshotsOf(
        () => true,
        () => this.queries.list(),
      ),
    );
  }

  watch(id: number) {
    return this.watchers.get(`incident ${id}`, () =>
      this.snapshotsOf(
        (change) => change === "all" || change === id,
        () => this.queries.get(id),
      ),
    );
  }

  private snapshotsOf(concerns: (change: Change) => boolean, read: () => Promise<unknown>) {
    return snapshots({ changes: this.feed.changes, concerns, read, onError: this.onError });
  }

  ping() {
    return this.queries.ping();
  }
}
