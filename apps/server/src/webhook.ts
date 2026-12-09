import { storable } from "./storable.js";

export interface IncomingAlert {
  fingerprint: string;
  status: "firing" | "resolved";
  startsAt: string;
  endsAt: string | null;
  labels: Record<string, string>;
  annotations: Record<string, string>;
}

export class InvalidWebhook extends Error {}

const MAX_ALERTS = 100;
const MAX_KEYS = 50;
const MAX_VALUE = 500;

/** Alert text ends up in the database and the model prompt, so its size is limited here. */
function strings(value: unknown, field: string): Record<string, string> {
  if (value === undefined) return {};
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new InvalidWebhook(`${field} must be an object`);
  }
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, MAX_KEYS)
      .map(([key, item]) => [clean(key), clean(String(item))]),
  );
}

// Cut first: cutting can split a surrogate pair, which storable() then repairs.
const clean = (text: string) => storable(text.slice(0, MAX_VALUE));

function time(value: unknown, field: string): string {
  const parsed = typeof value === "string" ? new Date(value) : undefined;
  if (!parsed || Number.isNaN(parsed.getTime())) throw new InvalidWebhook(`${field} is not a time`);
  return parsed.toISOString();
}

/** Reads an Alertmanager webhook body. */
export function parseWebhook(body: unknown): IncomingAlert[] {
  const alerts = (body as { alerts?: unknown } | undefined)?.alerts;
  if (!Array.isArray(alerts) || alerts.length === 0 || alerts.length > MAX_ALERTS) {
    throw new InvalidWebhook(`alerts must be a list of 1 to ${MAX_ALERTS}`);
  }
  return alerts.map((alert: Record<string, unknown>) => {
    const { fingerprint, status } = alert ?? {};
    if (typeof fingerprint !== "string" || !/^[\w-]{1,64}$/.test(fingerprint)) {
      throw new InvalidWebhook("fingerprint is missing or malformed");
    }
    if (status !== "firing" && status !== "resolved") {
      throw new InvalidWebhook("status must be firing or resolved");
    }
    return {
      fingerprint,
      status,
      startsAt: time(alert.startsAt, "startsAt"),
      // Alertmanager sends year 1 for "not ended yet".
      endsAt: status === "resolved" ? time(alert.endsAt, "endsAt") : null,
      labels: strings(alert.labels, "labels"),
      annotations: strings(alert.annotations, "annotations"),
    };
  });
}
