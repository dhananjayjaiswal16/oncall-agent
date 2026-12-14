import { setTimeout as sleep } from "node:timers/promises";

export interface RetryOptions {
  attempts: number;
  delayMs: number;
  giveUpOn?: (error: unknown) => boolean;
}

export async function retry<T>(
  work: () => Promise<T>,
  { attempts, delayMs, giveUpOn }: RetryOptions,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await work();
    } catch (error) {
      if (attempt >= attempts || giveUpOn?.(error)) throw error;
      await sleep(delayMs * attempt);
    }
  }
}
