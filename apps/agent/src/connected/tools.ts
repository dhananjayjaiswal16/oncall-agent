import type { Loki } from "../clients/loki.js";
import type { Prometheus } from "../clients/prometheus.js";
import { DEFAULT_LIMITS } from "../limits.js";
import { listAlerts } from "../tools/alerts.js";
import { queryMetrics } from "../tools/metrics.js";
import { clamp, type Tool } from "../tools/tool.js";
import { groupEntries, joinContinuations, toEntry } from "./log-lines.js";
import type { LogSource } from "./log-source.js";
import { mask } from "./mask.js";

const MAX_NAMES = 40;

export const searchAnyLogs = (source: LogSource, names: string[]): Tool => ({
  name: "search_logs",
  description:
    "Read recent logs of one source, grouped by message with a count and the latest line: " +
    "errors and warnings first, then rarest first.",
  parameters: {
    type: "object",
    properties: {
      service: { type: "string", enum: names },
      contains: { type: "string", description: "Only lines containing this text" },
      errorsAndWarningsOnly: { type: "boolean" },
      minutes: { type: "integer", description: "How far back, default 60, max 1440" },
      limit: { type: "integer", description: "Message groups to return, default 12, max 30" },
    },
    required: ["service"],
  },
  run: async ({ service, contains, errorsAndWarningsOnly, minutes, limit }) => {
    // Only a name that was offered can be read.
    const known = names.find((name) => name === service);
    if (!known) throw new Error(`unknown service; choose one of ${names.join(", ")}`);
    const text = typeof contains === "string" && contains ? contains : undefined;
    const lines = await source.read(known, {
      minutes: clamp(minutes, 60, 1440),
      ...(text ? { contains: text } : {}),
    });
    const entries = joinContinuations(lines)
      .filter((line) => !text || line.includes(text))
      .map((line) => toEntry(mask(line)))
      .filter((entry) => !errorsAndWarningsOnly || entry.isProblem);
    return { lines: entries.length, groups: groupEntries(entries, clamp(limit, 12, 30)) };
  },
});

const listMetrics = (prometheus: Prometheus): Tool => ({
  name: "list_metrics",
  description:
    "List metric names. Give part of a name to narrow them down; give one full name to also see " +
    "its labels.",
  parameters: { type: "object", properties: { contains: { type: "string" } } },
  run: async ({ contains }) => {
    const part = typeof contains === "string" ? contains : "";
    const names = (await prometheus.metricNames()).filter((name) => name.includes(part));
    const shown = names.slice(0, 100);
    return {
      metrics: shown,
      ...(names.length > shown.length ? { more: names.length - shown.length } : {}),
      ...(names.includes(part) ? { labels: await prometheus.labelsOf(part) } : {}),
    };
  },
});

export interface AppSources {
  logs?: LogSource | undefined;
  prometheus?: Prometheus | undefined;
  loki?: Loki | undefined;
  now?: () => number;
}

/** The tools for a connected application, and the names its services go by. */
export async function createAppTools({ logs, prometheus, now = Date.now }: AppSources) {
  const names = logs ? (await logs.names()).slice(0, MAX_NAMES) : [];
  const tools: Tool[] = [];
  if (logs && names.length) tools.push(searchAnyLogs(logs, names));
  if (prometheus) {
    const metrics = queryMetrics(prometheus, DEFAULT_LIMITS.maxToolChars - 200, now);
    tools.push(listAlerts(prometheus), listMetrics(prometheus), {
      ...metrics,
      description:
        "Run a PromQL range query. Counters only grow, so use rate() on them. Find the names " +
        "with list_metrics first.",
    });
  }
  if (!tools.length) throw new Error("there are no logs or metrics to look at");
  return { tools, services: names };
}
