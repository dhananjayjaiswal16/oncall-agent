import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DailyBudget } from "../src/budget.js";
import { Gemini } from "../src/gemini.js";
import { investigate } from "../src/investigate.js";
import type { Content, Model, Part } from "../src/model.js";
import { createTools, groupLogs, type Tool } from "../src/tools.js";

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
    expect(JSON.stringify(seen[1]?.at(-1))).toContain("unknown call ids");
  });

  it("stops at the model call limit", async () => {
    const { model } = scripted();
    const limits = { maxModelCalls: 2, maxTokens: 1000, maxToolChars: 100 };
    await expect(investigate(model, [], "alert", undefined, limits)).rejects.toThrow("no report");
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
    await expect(gemini.generate("", [], [])).rejects.toThrow("429");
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
