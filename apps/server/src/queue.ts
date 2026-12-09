import type { ConnectionOptions, JobsOptions } from "bullmq";

export const QUEUE = "investigations";

export function connection(url: string): ConnectionOptions {
  const { hostname, port, pathname } = new URL(url);
  return { host: hostname, port: Number(port) || 6379, db: Number(pathname.slice(1)) || 0 };
}

/** One job per incident: adding it again while it waits or runs does nothing. */
export function jobOptions(incidentId: number, delayMs: number): JobsOptions {
  return {
    jobId: `incident-${incidentId}`,
    delay: delayMs,
    attempts: MAX_ATTEMPTS,
    backoff: { type: "fixed", delay: 30_000 },
    removeOnComplete: true,
    removeOnFail: true,
  };
}

export const MAX_ATTEMPTS = 3;

/** How long a new incident waits, so that related alerts can join it first. */
export const settleMs = () => Number(process.env.INVESTIGATE_DELAY_MS ?? 20_000);

export function required(name: string): string {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}
