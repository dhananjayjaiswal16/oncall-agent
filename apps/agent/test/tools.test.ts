import { describe, expect, it } from "vitest";
import { Loki } from "../src/clients/loki.js";
import { Prometheus, type Series } from "../src/clients/prometheus.js";
import { fitSeries, groupLogs } from "../src/tools/format.js";
import { createTools } from "../src/tools/index.js";

const requested: URL[] = [];
const fetchFn = (async (url) => {
  requested.push(new URL(url as string));
  return Response.json({ data: { result: [] } });
}) as typeof fetch;

const tools = createTools({
  prometheus: new Prometheus("http://prometheus", fetchFn),
  loki: new Loki("http://loki", fetchFn, () => 0),
  runbookDir: "../../runbooks",
});
const run = (name: string, args: Record<string, unknown>) =>
  tools.find((tool) => tool.name === name)!.run(args);

describe("tools", () => {
  it("does not read files outside the runbook directory", async () => {
    await expect(run("read_runbook", { name: "../package.json" })).rejects.toThrow();
  });

  it("does not let a service name inject into a log query", async () => {
    await expect(run("search_logs", { service: 'x"} |= "' })).rejects.toThrow();
  });

  it("builds the log query from its arguments", async () => {
    await run("search_logs", { service: "orders", contains: 'a "b"', errorsAndWarningsOnly: true });
    expect(requested.at(-1)?.searchParams.get("query")).toBe(
      '{job="shop", service="orders"} |~ "\\"level\\":(40|50|60)" |= "a \\"b\\""',
    );
  });

  it("limits how far back metrics go", async () => {
    await run("query_metrics", { promql: "up", minutes: 600 });
    const params = requested.at(-1)!.searchParams;
    expect(Number(params.get("end")) - Number(params.get("start"))).toBe(3600);
  });
});

describe("fitSeries", () => {
  it("fits large results, keeps the newest points and says what it left out", () => {
    const result: Series[] = Array.from({ length: 30 }, (_, series) => ({
      metric: { service: "orders", route: "/orders", status: String(200 + series) },
      values: Array.from({ length: 60 }, (_, i) => [i, String(i)] as [number, string]),
    }));
    const fitted = fitSeries(result, 3800);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3800);
    expect(fitted.omittedSeries).toBe(30 - fitted.series.length);
    expect(fitted.series[0]?.values.at(-1)?.[1]).toBe(59);
  });
});

describe("groupLogs", () => {
  it("keeps a rare message visible among many repeats", () => {
    const line = (msg: string, level = 50) => JSON.stringify({ level, msg });
    const lines = [
      ...Array<string>(500).fill(line("could not save")),
      line("connection checked out", 40),
    ];
    const groups = groupLogs(lines, 1);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.latest).toContain("checked out");
  });
});
