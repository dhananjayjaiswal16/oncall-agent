/** Turns what the API stores into words for people. */
import type {
  ActionRecord,
  IncidentSummary,
  Proposal,
  Report,
  Status,
} from "@oncall/server/contract";

export const STATUS_LABELS: Record<Status, string> = {
  open: "Waiting",
  investigating: "Investigating",
  reported: "Reported",
  resolved: "Resolved",
  failed: "Failed",
  dismissed: "Dismissed",
};

export const CATEGORY_LABELS: Record<Report["category"], string> = {
  bad_deploy: "Bad deployment",
  config_error: "Configuration error",
  connection_leak: "Connection leak",
  memory_leak: "Memory leak",
  slow_query: "Slow query",
  slow_dependency: "Slow dependency",
  disk_full: "Full disk",
  traffic_increase: "More traffic",
  no_problem: "No problem",
  other: "Other",
};

export const CONFIDENCE_LABELS: Record<Report["confidence"], string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
};

export const ACTION_LABELS: Record<Report["action"], string> = {
  rollback: "Roll back",
  revert_config: "Revert the configuration",
  restart: "Restart",
  scale: "Add capacity",
  investigate: "Investigate further",
  none: "Do nothing",
};

interface Wording {
  act: string;
  doing: string;
  done: string;
}

export const REMEDY_WORDS: Record<Proposal["kind"], Wording> = {
  rollback: { act: "Roll back", doing: "Rolling back", done: "Rolled back" },
  revert_config: {
    act: "Revert the configuration of",
    doing: "Reverting the configuration of",
    done: "Reverted the configuration of",
  },
  restart: { act: "Restart", doing: "Restarting", done: "Restarted" },
};

export function describeAction({ kind, service, status, detail }: ActionRecord) {
  const words = REMEDY_WORDS[kind];
  const act = words.act.toLowerCase();
  switch (status) {
    case "approved":
      return { title: `Approved: ${act} ${service}`, note: "About to start." };
    case "running":
      return { title: `${words.doing} ${service}`, note: "" };
    case "succeeded":
      return { title: `${words.done} ${service}`, note: "Approved by the operator." };
    case "failed":
      return { title: `Could not ${act} ${service}`, note: detail ?? "" };
    case "expired":
      return { title: `Did not ${act} ${service}`, note: detail ?? "" };
  }
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

export function describeStep(tool: string, args: Record<string, unknown>) {
  switch (tool) {
    case "list_alerts":
      return { title: "Checked which alerts are firing" };
    case "list_changes":
      return { title: "Looked for recent deployments and configuration changes" };
    case "list_metrics": {
      const part = text(args.contains);
      return { title: "Looked up which metrics there are", ...(part ? { code: part } : {}) };
    }
    case "query_metrics":
      return { title: "Queried metrics", code: text(args.promql) };
    case "search_logs": {
      const errors = args.errorsAndWarningsOnly ? " for errors and warnings" : "";
      const containing = text(args.contains);
      return {
        title: `Searched the ${text(args.service)} logs${errors}`,
        ...(containing ? { code: containing } : {}),
      };
    }
    case "read_runbook":
      return text(args.name)
        ? { title: "Read a runbook", code: text(args.name) }
        : { title: "Listed the runbooks" };
    default:
      return { title: `Used ${tool}` };
  }
}

/** What the list says about an incident: the cause once known, otherwise where it stands. */
export function outcome({ status, report, failure, attempts }: IncidentSummary): string {
  if (report) return report.cause;
  if (status === "investigating") {
    return attempts > 1 ? `Investigating, attempt ${attempts}` : "Investigating";
  }
  if (status === "open") return "Waiting for the agent";
  return failure ?? "No report";
}

/** A log line is often JSON held in a string: shown as the object it is. */
function unpack(_key: string, value: unknown): unknown {
  if (typeof value !== "string" || !/^\s*[{[]/.test(value)) return value;
  try {
    return JSON.parse(value, unpack) as unknown;
  } catch {
    return value;
  }
}

/** Tool output is JSON, unless it was cut short or is an error message. */
export function readable(output: string): string {
  try {
    return JSON.stringify(JSON.parse(output, unpack), null, 2);
  } catch {
    return output;
  }
}

export function elapsed(from: string, to: string): string {
  const seconds = Math.max(0, Math.round((Date.parse(to) - Date.parse(from)) / 1000));
  if (seconds < 60) return `+${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `+${minutes} min ${seconds % 60} s`;
  return `+${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

export const utcTime = (iso: string) => `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
