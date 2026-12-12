import type { Prometheus } from "../clients/prometheus.js";
import { fitSeries } from "./format.js";
import { clamp, type Tool } from "./tool.js";

export const queryMetrics = (
  prometheus: Prometheus,
  maxChars: number,
  now: () => number,
): Tool => ({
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
    const step = Math.max(15, Math.floor(window / 20));
    const series = await prometheus.queryRange(String(promql), end - window, end, step);
    return fitSeries(series, maxChars);
  },
});
