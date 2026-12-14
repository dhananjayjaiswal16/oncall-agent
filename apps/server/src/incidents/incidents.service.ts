import type { InvestigationQueue } from "../investigations/queue.js";
import type { AlertIntake } from "./alert-intake.js";
import type { IncomingAlert } from "./alertmanager.js";
import type { IncidentQueries } from "./incident-queries.js";

export class IncidentsService {
  constructor(
    private readonly intake: AlertIntake,
    private readonly queries: IncidentQueries,
    private readonly queue: InvestigationQueue,
    private readonly onError: (error: Error) => void,
  ) {}

  /** Saves the alerts first; queueing is best effort, as the worker re-queues what is missed. */
  async receive(alerts: IncomingAlert[]): Promise<number[]> {
    const ids = await this.intake.ingest(alerts);
    for (const id of ids) await this.queue.enqueue(id).catch(this.onError);
    return ids;
  }

  list() {
    return this.queries.list();
  }

  get(id: number) {
    return this.queries.get(id);
  }

  ping() {
    return this.queries.ping();
  }
}
