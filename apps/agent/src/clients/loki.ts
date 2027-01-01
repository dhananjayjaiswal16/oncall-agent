import { z } from "zod";
import { getJson } from "./http.js";

const namesSchema = z.object({ data: z.array(z.string()).optional() });

const rangeSchema = z.object({
  data: z.object({
    result: z.array(z.object({ values: z.array(z.tuple([z.string(), z.string()])) })),
  }),
});

export class Loki {
  constructor(
    private readonly url: string,
    private readonly fetchFn: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {}

  labels(minutes: number): Promise<string[]> {
    return this.names("labels", minutes);
  }

  labelValues(label: string, minutes: number): Promise<string[]> {
    return this.names(`label/${encodeURIComponent(label)}/values`, minutes);
  }

  private async names(path: string, minutes: number): Promise<string[]> {
    const params = new URLSearchParams(this.window(minutes));
    const url = `${this.url}/loki/api/v1/${path}?${params}`;
    return (await getJson(url, namesSchema, this.fetchFn)).data ?? [];
  }

  private window(minutes: number) {
    return {
      start: `${(this.now() - minutes * 60_000) * 1_000_000}`,
      end: `${this.now() * 1_000_000}`,
    };
  }

  async query(logql: string, minutes: number, limit: number): Promise<string[]> {
    const params = new URLSearchParams({
      query: logql,
      ...this.window(minutes),
      limit: String(limit),
      direction: "backward",
    });
    const url = `${this.url}/loki/api/v1/query_range?${params}`;
    const body = await getJson(url, rangeSchema, this.fetchFn);
    return body.data.result
      .flatMap((stream) => stream.values)
      .sort((a, b) => b[0].localeCompare(a[0]))
      .slice(0, limit)
      .map(([, line]) => line);
  }
}
