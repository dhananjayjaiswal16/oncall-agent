import type { Loki } from "../clients/loki.js";
import type { Prometheus } from "../clients/prometheus.js";
import { DEFAULT_LIMITS } from "../limits.js";
import { listAlerts } from "./alerts.js";
import { listChanges } from "./changes.js";
import { searchLogs } from "./logs.js";
import { queryMetrics } from "./metrics.js";
import { readRunbook } from "./runbooks.js";
import type { Tool } from "./tool.js";

export type { Tool } from "./tool.js";

export interface ToolSources {
  prometheus: Prometheus;
  loki: Loki;
  runbookDir: string;
  now?: () => number;
}

/** Every tool only reads. Nothing here can change the system under investigation. */
export function createTools({ prometheus, loki, runbookDir, now = Date.now }: ToolSources): Tool[] {
  // A little under the limit, so that a fitted result is never truncated.
  const maxMetricChars = DEFAULT_LIMITS.maxToolChars - 200;
  return [
    listAlerts(prometheus),
    queryMetrics(prometheus, maxMetricChars, now),
    searchLogs(loki),
    listChanges(loki),
    readRunbook(runbookDir),
  ];
}
