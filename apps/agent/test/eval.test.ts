import { describe, expect, it } from "vitest";
import { FAULTS, isFaultName } from "../../demo-shop/src/faults.js";
import { score } from "../src/eval/score.js";
import { SCENARIOS } from "../src/eval/scenarios.js";
import type { Result } from "../src/investigate.js";

const ports: Record<string, number> = { orders: 4101, inventory: 4102, traffic: 4104 };
const scenario = SCENARIOS.find((s) => s.name === "bad-config")!;

const result = (overrides: Partial<Result["report"]> = {}): Result => ({
  report: {
    cause: "wrong inventory address",
    category: "config_error",
    service: "orders",
    action: "revert_config",
    evidence: [{ call: "c1", finding: "config change" }],
    confidence: "high",
    suggestedAction: "revert",
    ...overrides,
  },
  sources: {
    c1: { tool: "search_logs", args: {}, output: "connect ECONNREFUSED 10.0.0.2:8081" },
    c2: { tool: "search_logs", args: { contains: ":8081" }, output: "[]" },
  },
  modelCalls: 2,
  tokens: 10,
});

describe("score", () => {
  it("passes a correct report", () => {
    expect(score(scenario, result()).passed).toBe(true);
  });

  it("fails a right answer whose cited evidence does not show it", () => {
    const marks = score(scenario, result({ evidence: [{ call: "c2", finding: "x" }] }));
    expect(marks).toMatchObject({ category: true, evidence: false, passed: false });
  });

  it("fails a right cause with a wrong action", () => {
    expect(score(scenario, result({ action: "restart" })).passed).toBe(false);
  });
});

describe("evidence from metrics", () => {
  const traffic = SCENARIOS.find((s) => s.name === "traffic-spike")!;
  const measured = (output: string): Result => ({
    ...result({ evidence: [{ call: "c1", finding: "rate rose" }] }),
    sources: {
      c1: {
        tool: "query_metrics",
        args: { promql: "sum(rate(http_requests_total[1m]))" },
        output,
      },
    },
  });

  it("accepts an aggregated query whose result lost the metric name", () => {
    expect(score(traffic, measured('{"series":[{"metric":{},"values":[]}]}')).evidence).toBe(true);
  });

  it("rejects a query that returned nothing", () => {
    expect(score(traffic, measured('{"series":[]}')).evidence).toBe(false);
  });
});

describe("scenarios", () => {
  it("only use faults that exist, on the port of the service that owns them", () => {
    for (const { name, faults } of SCENARIOS) {
      for (const [port, fault] of faults) {
        if (!isFaultName(fault)) throw new Error(`${name} uses unknown fault ${fault}`);
        expect(port).toBe(ports[FAULTS[fault]]);
      }
    }
  });

  it("cover every fault the shop can inject", () => {
    const used = SCENARIOS.flatMap((s) => s.faults.map(([, fault]) => fault));
    expect(Object.keys(FAULTS).filter((fault) => !used.includes(fault))).toEqual([]);
  });
});
