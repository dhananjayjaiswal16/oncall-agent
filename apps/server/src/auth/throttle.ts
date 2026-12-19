const WINDOW_MS = 60_000;
const MAX_FAILURES = 5;
const MAX_CLIENTS = 10_000;

/**
 * Counts failures per client, so that a stranger who guesses cannot lock the operator out. What
 * stops the guessing itself is the length of the password.
 */
export class Throttle {
  private readonly failures = new Map<string, number[]>();

  constructor(private readonly now: () => number = Date.now) {}

  blocked(client: string): boolean {
    return this.recent(client).length >= MAX_FAILURES;
  }

  fail(client: string): void {
    const recent = this.recent(client);
    // Oldest first: forgetting a client is better than growing without limit.
    if (this.failures.size >= MAX_CLIENTS && !this.failures.has(client)) {
      this.failures.delete(this.failures.keys().next().value!);
    }
    this.failures.set(client, [...recent, this.now()]);
  }

  private recent(client: string): number[] {
    const since = this.now() - WINDOW_MS;
    const recent = (this.failures.get(client) ?? []).filter((at) => at > since);
    if (!recent.length) this.failures.delete(client);
    return recent;
  }
}
