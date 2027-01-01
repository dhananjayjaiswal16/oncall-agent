import type { Report } from "@oncall/agent/report";
import { SHOP_SERVICES } from "@oncall/agent/services";
import type { Source } from "../incidents/incident.js";

/** The fixed list of things that can be done. A report's other suggestions are for a person. */
export const REMEDIES = ["rollback", "revert_config", "restart"] as const;
export type Remedy = (typeof REMEDIES)[number];
export type Target = (typeof SHOP_SERVICES)[number];

export type ActionStatus = "approved" | "running" | "succeeded" | "failed" | "expired";

export interface ActionRecord {
  id: number;
  attempt: number;
  kind: Remedy;
  service: Target;
  status: ActionStatus;
  approvedAt: Date;
  expiresAt: Date;
  finishedAt: Date | null;
  detail: string | null;
}

export interface Proposal {
  kind: Remedy;
  service: Target;
  /** The attempt whose report suggests it. */
  attempt: number;
}

/** These still stand: the action is on its way or has been done. */
const STANDING: readonly ActionStatus[] = ["approved", "running", "succeeded"];

export interface Reported {
  source: Source;
  status: string;
  attempts: number;
  report: Report | null;
}

export function proposalFor(
  { source, status, attempts, report }: Reported,
  actions: Pick<ActionRecord, "attempt" | "status">[],
): Proposal | null {
  // Only while the problem is still there, and only in the demo shop: a connected application may
  // have services of the same names, and nothing here can act on it.
  if (source !== "demo" || status !== "reported" || !report) return null;
  const kind = REMEDIES.find((remedy) => remedy === report.action);
  const service = SHOP_SERVICES.find((name) => name === report.service);
  if (!kind || !service) return null;
  if (actions.some((a) => a.attempt === attempts && STANDING.includes(a.status))) return null;
  return { kind, service, attempt: attempts };
}
