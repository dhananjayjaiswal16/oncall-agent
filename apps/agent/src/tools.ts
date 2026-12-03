import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";
import type { ToolDeclaration } from "./model.js";

export interface Tool extends ToolDeclaration {
  run(args: Record<string, unknown>): Promise<unknown>;
}

export interface ToolOptions {
  prometheusUrl: string;
  lokiUrl: string;
  runbookDir: string;
  fetchFn?: typeof fetch;
  now?: () => number;
}

const SERVICES = ["gateway", "orders", "inventory"];

const clamp = (value: unknown, fallback: number, max: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
};

type Series = { metric: object; values: [number, string][] };

/** Shrinks a metrics result until it fits, keeping the newest points and saying what was left out. */
export function fitSeries(result: Series[], maxChars = 3800) {
  let series = Math.min(result.length, 12);
  let points = 20;
  for (;;) {
    const shown = result.slice(0, series).map(({ metric, values }) => ({
      metric,
      // [UTC time, value], oldest first
      values: values.slice(-points).map(([t, v]) => {
        const n = Number(v);
        return [
          new Date(t * 1000).toISOString().slice(11, 19),
          Number.isFinite(n) ? Number(n.toFixed(3)) : v,
        ];
      }),
    }));
    const omittedSeries = result.length - series;
    const fitted = {
      ...(omittedSeries
        ? { omittedSeries, hint: "aggregate with sum by (...) to see all of them" }
        : {}),
      series: shown,
    };
    if (JSON.stringify(fitted).length <= maxChars || (series === 1 && points <= 2)) return fitted;
    if (points > 5) points = Math.ceil(points / 2);
    else if (series > 1) series--;
    else points--;
  }
}

/** Groups repeats of a message, so that a few rare lines are not buried under thousands of errors. */
export function groupLogs(lines: string[], maxGroups: number) {
  const groups = new Map<string, { count: number; latest: string }>();
  for (const line of lines) {
    let key = line;
    try {
      const { level, msg } = JSON.parse(line) as { level?: number; msg?: string };
      if (msg) key = `${level} ${msg}`;
    } catch {
      // Not JSON: group by the whole line.
    }
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { count: 1, latest: line.slice(0, 400) });
  }
  // Rarest first: unusual lines are the most telling and must survive truncation.
  return [...groups.values()].sort((a, b) => a.count - b.count).slice(0, maxGroups);
}

/** Every tool only reads. Nothing here can change the system under investigation. */
export function createTools(options: ToolOptions): Tool[] {
  const { prometheusUrl, lokiUrl, runbookDir, fetchFn = fetch, now = Date.now } = options;

  const getJson = async (url: string) => {
    const response = await fetchFn(url, { signal: AbortSignal.timeout(10_000) });
    if (!response.ok)
      throw new Error(`${response.status}: ${(await response.text()).slice(0, 300)}`);
    return response.json();
  };

  const queryLogs = async (logql: string, minutes: number, limit: number) => {
    const params = new URLSearchParams({
      query: logql,
      start: `${(now() - minutes * 60_000) * 1_000_000}`,
      end: `${now() * 1_000_000}`,
      limit: String(limit),
      direction: "backward",
    });
    const body = (await getJson(`${lokiUrl}/loki/api/v1/query_range?${params}`)) as {
      data: { result: { values: [string, string][] }[] };
    };
    return body.data.result
      .flatMap((stream) => stream.values)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, limit)
      .map(([, line]) => line);
  };

  return [
    {
      name: "list_alerts",
      description: "List the alerts that are firing now.",
      run: async () => {
        const body = (await getJson(`${prometheusUrl}/api/v1/alerts`)) as {
          data: { alerts: { labels: object; state: string; activeAt: string }[] };
        };
        return body.data.alerts.map(({ labels, state, activeAt }) => ({ labels, state, activeAt }));
      },
    },
    {
      name: "query_metrics",
      description:
        "Run a PromQL range query. Counters only grow, so use rate() on them. Metrics: http_requests_total{service,route,status}, " +
        "http_request_duration_seconds_bucket{service,route}, db_pool_in_use_ratio, db_pool_waiting, " +
        "process_resident_memory_bytes, nodejs_eventloop_lag_seconds.",
      parameters: {
        type: "object",
        properties: {
          promql: { type: "string" },
          minutes: { type: "integer", description: "How far back to look, default 10, max 60" },
        },
        required: ["promql"],
      },
      run: async ({ promql, minutes }) => {
        const end = Math.floor(now() / 1000);
        const window = clamp(minutes, 10, 60) * 60;
        const params = new URLSearchParams({
          query: String(promql),
          start: String(end - window),
          end: String(end),
          step: String(Math.max(15, Math.floor(window / 20))),
        });
        const body = (await getJson(`${prometheusUrl}/api/v1/query_range?${params}`)) as {
          data: { result: Series[] };
        };
        return fitSeries(body.data.result);
      },
    },
    {
      name: "search_logs",
      description:
        "Read recent logs of one service, grouped by message with a count and the latest line, " +
        "rarest first.",
      parameters: {
        type: "object",
        properties: {
          service: { type: "string", enum: SERVICES },
          contains: { type: "string", description: "Only lines containing this text" },
          errorsAndWarningsOnly: { type: "boolean" },
          minutes: { type: "integer", description: "Default 10, max 60" },
          limit: { type: "integer", description: "Message groups to return, default 20, max 50" },
        },
        required: ["service"],
      },
      run: async ({ service, contains, errorsAndWarningsOnly, minutes, limit }) => {
        if (!SERVICES.includes(String(service))) throw new Error("unknown service");
        let logql = `{job="shop", service="${String(service)}"}`;
        if (errorsAndWarningsOnly) logql += ' |~ "\\"level\\":(40|50|60)"';
        if (contains) logql += ` |= ${JSON.stringify(String(contains))}`;
        return groupLogs(
          await queryLogs(logql, clamp(minutes, 10, 60), 2000),
          clamp(limit, 20, 50),
        );
      },
    },
    {
      name: "list_changes",
      description: "List deployments and configuration changes of the last hour, newest first.",
      run: async () =>
        (
          await queryLogs('{job="shop"} |~ "\\"event\\":\\"(deployment|config_change)\\""', 60, 10)
        ).map((line) => line.slice(0, 400)),
    },
    {
      name: "read_runbook",
      description: "Read a runbook. Call without a name to list the runbooks.",
      parameters: { type: "object", properties: { name: { type: "string" } } },
      run: async ({ name }) => {
        const names = (await readdir(runbookDir)).filter((file) => file.endsWith(".md"));
        if (!name) return names;
        // Only exact file names from the directory, so a path cannot escape it.
        if (!names.includes(String(name))) throw new Error("no such runbook");
        return readFile(join(runbookDir, String(name)), "utf8");
      },
    },
  ];
}
