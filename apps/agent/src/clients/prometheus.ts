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
