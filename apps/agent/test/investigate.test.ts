import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DailyBudget, parseDailyCap } from "../src/budget.js";
import { AgentGaveUp, QuotaExhausted } from "../src/errors.js";
import { Gemini } from "../src/gemini.js";
import { investigate } from "../src/investigate.js";
import type { Content, Model, Part } from "../src/model.js";
import { createTools, fitSeries, groupLogs, type Tool } from "../src/tools.js";

const scripted = (...turns: Part[][]) => {
  const seen: Content[][] = [];
  const model: Model = {
    async generate(_system, history) {
      seen.push(structuredClone(history));
      return { content: { role: "model", parts: turns[seen.length - 1] ?? [] }, tokens: 10 };
    },
  };
  return { model, seen };
};

const call = (name: string, args: Record<string, unknown> = {}): Part => ({
  functionCall: { name, args },
});

const report = (id: string) =>
  call("submit_report", {
    cause: "bad deploy",
    category: "bad_deploy",
    service: "orders",
    action: "rollback",
    evidence: [{ call: id, finding: "errors" }],
    confidence: "high",
    suggestedAction: "roll back",
  });

const logs: Tool = { name: "logs", description: "", run: async () => "x".repeat(10_000) };

describe("investigate", () => {
  it("runs tools, truncates their output and returns the report", async () => {
    const { model, seen } = scripted([call("logs")], [report("c1")]);
    const result = await investigate(model, [logs], "alert");
    expect(result).toMatchObject({ modelCalls: 2, tokens: 20, report: { cause: "bad deploy" } });
    const response = seen[1]?.at(-1)?.parts[0]?.functionResponse?.response;
    expect((response?.result as string).length).toBe(4000);
  });

  it("rejects evidence that cites a call which never happened", async () => {
    const { model, seen } = scripted([report("c9")], [call("logs")], [report("c1")]);
    expect((await investigate(model, [logs], "alert")).modelCalls).toBe(3);
    expect(JSON.stringify(seen[1]?.at(-1))).toContain("valid ids are");
  });

  it("stops at the model call limit", async () => {
    const { model } = scripted();
    const limits = { maxModelCalls: 2, maxTokens: 1000, maxToolChars: 100 };
    await expect(investigate(model, [], "alert", undefined, limits)).rejects.toThrow(AgentGaveUp);
  });
});

describe("tools", () => {
  const tools = createTools({ prometheusUrl: "", lokiUrl: "", runbookDir: "../../runbooks" });
  const tool = (name: string) => tools.find((t) => t.name === name)!;

  it("does not read files outside the runbook directory", async () => {
    await expect(tool("read_runbook").run({ name: "../package.json" })).rejects.toThrow();
  });

  it("does not let a service name inject into a log query", async () => {
    await expect(tool("search_logs").run({ service: 'x"} |= "' })).rejects.toThrow();
  });
});

describe("Gemini", () => {
  it("retries when rate limited and keeps the key out of errors", async () => {
    let requests = 0;
    const fetchFn = (async () => {
      requests++;
      return new Response("quota", { status: 429 });
    }) as typeof fetch;
    const gemini = new Gemini({
      apiKey: "secret-key",
      model: "m",
      attempts: 2,
      retryMs: 1,
      fetchFn,
    });
    const error = await gemini.generate("", [], []).catch((e: Error) => e.message);
    expect(requests).toBe(2);
    expect(error).toContain("429");
    expect(error).not.toContain("secret-key");
  });
});

describe("quota protection", () => {
  it("stops at the daily budget and starts again the next day", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "budget-")), "usage.json");
    let day = "2027-01-01";
    const budget = new DailyBudget(file, "m", 2, () => day);
    await budget.take();
    await budget.take();
    await expect(budget.take()).rejects.toThrow("used up");
    day = "2027-01-02";
    expect(await budget.take()).toBe(1);
  });

  it("does not send a request once the budget refuses", async () => {
    let sent = 0;
    const fetchFn = (async () => {
      sent++;
      return new Response("{}");
    }) as typeof fetch;
    const beforeRequest = async () => {
      throw new Error("budget used up");
    };
    const gemini = new Gemini({ apiKey: "k", model: "m", fetchFn, beforeRequest });
    await expect(gemini.generate("", [], [])).rejects.toThrow("budget");
    expect(sent).toBe(0);
  });

  it("does not retry when the daily quota is gone", async () => {
    let sent = 0;
    const fetchFn = (async () => {
      sent++;
      return new Response("GenerateRequestsPerDayPerProject", { status: 429 });
    }) as typeof fetch;
    const gemini = new Gemini({ apiKey: "k", model: "m", retryMs: 1, fetchFn });
    await expect(gemini.generate("", [], [])).rejects.toThrow(QuotaExhausted);
    expect(sent).toBe(1);
  });
});

describe("groupLogs", () => {
  it("keeps a rare message visible among many repeats", () => {
    const line = (msg: string, level = 50) => JSON.stringify({ level, msg });
    const lines = [...Array(500).fill(line("could not save")), line("connection checked out", 40)];
    const groups = groupLogs(lines, 1);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.latest).toContain("checked out");
  });
});

describe("DailyBudget.remaining", () => {
  it("reports what is left without using any", async () => {
    const file = join(await mkdtemp(join(tmpdir(), "budget-")), "usage.json");
    const budget = new DailyBudget(file, "m", 3, () => "2027-01-01");
    await budget.take();
    expect(await budget.remaining()).toBe(2);
    expect(await budget.remaining()).toBe(2);
  });
});

describe("the last turn", () => {
  it("offers only the report tool and requires it", async () => {
    const offered: [string[], string | undefined][] = [];
    const model: Model = {
      async generate(_system, _history, tools, mustCall) {
        offered.push([tools.map((t) => t.name), mustCall]);
        const part = offered.length === 1 ? call("logs") : report("c1");
        return { content: { role: "model", parts: [part] }, tokens: 1 };
      },
    };
    const limits = { maxModelCalls: 2, maxTokens: 1000, maxToolChars: 100 };
    await investigate(model, [logs], "alert", undefined, limits);
    expect(offered[1]).toEqual([["submit_report"], "submit_report"]);
  });

  it("does not accept a failed call as evidence", async () => {
    const broken: Tool = {
      name: "broken",
      description: "",
      run: async () => Promise.reject(new Error("down")),
    };
    const { model } = scripted([call("broken")], [report("c1")], [call("logs")], [report("c2")]);
    expect((await investigate(model, [broken, logs], "alert")).modelCalls).toBe(4);
  });
});

describe("fitSeries", () => {
  it("fits large results, keeps the newest points and says what it left out", () => {
    const result = Array.from({ length: 30 }, (_, series) => ({
      metric: { service: "orders", route: "/orders", status: String(200 + series) },
      values: Array.from({ length: 60 }, (_, i) => [i, String(i)] as [number, string]),
    }));
    const fitted = fitSeries(result);
    expect(JSON.stringify(fitted).length).toBeLessThanOrEqual(3800);
    expect(fitted.omittedSeries).toBe(30 - fitted.series.length);
    expect(fitted.series[0]?.values.at(-1)?.[1]).toBe(59);
  });
});

describe("the request cap", () => {
  const newFile = async () => join(await mkdtemp(join(tmpdir(), "budget-")), "usage.json");

  it("counts every request when many run at once", async () => {
    const budget = new DailyBudget(await newFile(), "m", 100, () => "d");
    await Promise.all(Array.from({ length: 10 }, () => budget.take()));
    expect(await budget.remaining()).toBe(90);
  });

  it("refuses to guess when its file is damaged", async () => {
    const file = await newFile();
    await writeFile(file, "");
    await expect(new DailyBudget(file, "m", 5).take()).rejects.toThrow("damaged");
  });

  it("honours a cap of zero and rejects a typo", () => {
    expect(parseDailyCap("0", 100)).toBe(0);
    expect(parseDailyCap(undefined, 100)).toBe(100);
    expect(() => parseDailyCap("1O", 100)).toThrow("whole number");
  });
});
