import { z } from "zod";
import { getJson } from "./http.js";

const alertsSchema = z.object({
  data: z.object({
    alerts: z.array(
      z.object({
        labels: z.record(z.string(), z.string()),
        state: z.string(),
        activeAt: z.string(),
      }),
    ),
  }),
});

const namesSchema = z.object({ data: z.array(z.string()) });
const seriesSchema = z.object({ data: z.array(z.record(z.string(), z.string())) });

const rangeSchema = z.object({
  data: z.object({
    result: z.array(
      z.object({
        metric: z.record(z.string(), z.string()),
        values: z.array(z.tuple([z.number(), z.string()])),
      }),
    ),
  }),
});

export type Alert = z.infer<typeof alertsSchema>["data"]["alerts"][number];
export type Series = z.infer<typeof rangeSchema>["data"]["result"][number];

export class Prometheus {
  constructor(
    private readonly url: string,
    private readonly fetchFn: typeof fetch = fetch,
  ) {}

  /** Pending alerts as well as firing ones. */
  async alerts(): Promise<Alert[]> {
    const body = await getJson(`${this.url}/api/v1/alerts`, alertsSchema, this.fetchFn);
    return body.data.alerts;
  }

  async firingAlerts(): Promise<Alert[]> {
    return (await this.alerts()).filter((alert) => alert.state === "firing");
  }

  async metricNames(): Promise<string[]> {
    const url = `${this.url}/api/v1/label/__name__/values`;
    return (await getJson(url, namesSchema, this.fetchFn)).data;
  }

  /** The labels of one metric, each with a few of its values. */
  async labelsOf(metric: string): Promise<Record<string, string[]>> {
    const params = new URLSearchParams({ "match[]": metric });
    const url = `${this.url}/api/v1/series?${params}`;
    const values = new Map<string, Set<string>>();
    for (const series of (await getJson(url, seriesSchema, this.fetchFn)).data) {
      for (const [label, value] of Object.entries(series)) {
        if (label === "__name__") continue;
        const seen = values.get(label) ?? values.set(label, new Set()).get(label)!;
        if (seen.size < 8) seen.add(value);
      }
    }
    return Object.fromEntries([...values].map(([label, seen]) => [label, [...seen]]));
  }

  async queryRange(
    promql: string,
    startSeconds: number,
    endSeconds: number,
    stepSeconds: number,
  ): Promise<Series[]> {
    const params = new URLSearchParams({
      query: promql,
      start: String(startSeconds),
      end: String(endSeconds),
      step: String(stepSeconds),
    });
    const url = `${this.url}/api/v1/query_range?${params}`;
    return (await getJson(url, rangeSchema, this.fetchFn)).data.result;
  }
}
