import type { Db } from "../../src/database/postgres.js";
import type { IncomingAlert } from "../../src/incidents/alertmanager.js";

export const alert = (fingerprint: string, extra: Partial<IncomingAlert> = {}): IncomingAlert => ({
  fingerprint,
  status: "firing",
  startsAt: "2027-01-01T10:00:00.000Z",
  endsAt: null,
  labels: { alertname: "HighErrorRate", service: "orders" },
  annotations: {},
  ...extra,
});

export const resolved = (fingerprint: string) =>
  alert(fingerprint, { status: "resolved", endsAt: "2027-01-01T10:05:00.000Z" });

/** The same alert starting a second time. */
export const again = (fingerprint: string) =>
  alert(fingerprint, { startsAt: "2027-01-01T11:00:00.000Z" });

export const age = (db: Db, minutes: number) =>
  db.query("UPDATE incident SET opened_at = now() - make_interval(mins => $1)", [minutes]);
