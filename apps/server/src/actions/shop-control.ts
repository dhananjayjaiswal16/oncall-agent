import { setTimeout as sleep } from "node:timers/promises";
import type { Remedy, Target } from "./action.js";

export interface Outcome {
  changed: boolean;
  detail: string;
}

/** The only way the system under investigation can be changed. */
export interface ShopControl {
  apply(kind: Remedy, service: Target): Promise<Outcome>;
}

export interface HttpShopControlOptions {
  urls: Record<Target, string>;
  token: string;
  restartTimeoutMs?: number;
  pollMs?: number;
}

export class HttpShopControl implements ShopControl {
  constructor(private readonly options: HttpShopControlOptions) {}

  async apply(kind: Remedy, service: Target): Promise<Outcome> {
    const { urls, token } = this.options;
    const response = await fetch(`${urls[service]}/admin/actions/${kind}`, {
      method: "POST",
      headers: { authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`${service} answered ${response.status}`);
    const outcome = (await response.json()) as Outcome;
    if (kind === "restart") await this.waitUntilHealthy(service);
    return outcome;
  }

  private async waitUntilHealthy(service: Target): Promise<void> {
    const { urls, restartTimeoutMs = 60_000, pollMs = 1000 } = this.options;
    const end = Date.now() + restartTimeoutMs;
    while (Date.now() < end) {
      // Waits first: the old process is still answering for a moment.
      await sleep(pollMs);
      const healthy = await fetch(`${urls[service]}/health`, { signal: AbortSignal.timeout(2000) })
        .then((response) => response.ok)
        .catch(() => false);
      if (healthy) return;
    }
    throw new Error(`${service} did not come back after the restart`);
  }
}
