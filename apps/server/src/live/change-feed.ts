import { Subject, type Observable } from "rxjs";

/** An incident id, or "all" when changes may have been missed and everything should be re-read. */
export type Change = number | "all";

export const CHANGE_CHANNEL = "incident_changed";

export interface Subscription {
  close(): Promise<void>;
}

/** Subscribes to the database's announcements, and says once if the subscription is lost. */
export type Listen = (
  onPayload: (payload: string) => void,
  onLost: (error: Error) => void,
) => Promise<Subscription>;

const RETRY_MS = 2000;

/** One shared database subscription that reconnects itself, however many viewers there are. */
export class ChangeFeed {
  private readonly subject = new Subject<Change>();
  private subscription: Subscription | null = null;
  private retry: NodeJS.Timeout | undefined;
  private closed = false;

  constructor(
    private readonly listen: Listen,
    private readonly onError: (error: Error) => void,
    private readonly retryMs = RETRY_MS,
  ) {}

  get changes(): Observable<Change> {
    return this.subject.asObservable();
  }

  async start(): Promise<void> {
    try {
      const subscription = await this.listen(
        (payload) => this.subject.next(Number(payload)),
        (error) => this.lost(error),
      );
      if (this.closed) return await subscription.close();
      this.subscription = subscription;
      this.subject.next("all");
    } catch (error) {
      this.lost(error as Error);
    }
  }

  async close(): Promise<void> {
    this.closed = true;
    clearTimeout(this.retry);
    this.subject.complete();
    await this.subscription?.close();
  }

  private lost(error: Error): void {
    if (this.closed) return;
    this.onError(error);
    this.subscription = null;
    this.retry = setTimeout(() => void this.start(), this.retryMs);
  }
}
