import type { Report } from "@oncall/agent/report";
import type { ActionRecord, Proposal } from "../actions/action.js";
import type { IncomingAlert } from "./alertmanager.js";

export type Status = "open" | "investigating" | "reported" | "resolved" | "failed" | "dismissed";

export const AWAITING_REPORT: readonly Status[] = ["open", "investigating"];

export type Rating = "correct" | "wrong";

export interface Incident {
  id: number;
  title: string;
  status: Status;
  openedAt: Date;
  updatedAt: Date;
  resolvedAt: Date | null;
  attempts: number;
  report: Report | null;
  failure: string | null;
  modelCalls: number | null;
  tokens: number | null;
  rating: Rating | null;
}

export type AlertRecord = Omit<IncomingAlert, "startsAt" | "endsAt"> & {
  startsAt: Date;
  endsAt: Date | null;
};

export interface StepRecord {
  call: string;
  tool: string;
  args: Record<string, unknown>;
  output: string;
  failed: boolean;
  createdAt: Date;
}

export interface IncidentDetail extends Incident {
  alerts: AlertRecord[];
  steps: StepRecord[];
  actions: ActionRecord[];
  /** What an operator could approve now, if anything. */
  proposal: Proposal | null;
}

export const INCIDENT_COLUMNS = `id, title, status, opened_at AS "openedAt",
  updated_at AS "updatedAt", resolved_at AS "resolvedAt", attempts, report, failure,
  model_calls AS "modelCalls", tokens, rating`;
