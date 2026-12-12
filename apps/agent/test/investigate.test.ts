import { describe, expect, it } from "vitest";
import { AgentGaveUp } from "../src/errors.js";
import { investigate } from "../src/investigate.js";
import type { Tool } from "../src/tools/tool.js";
import { call, logsTool, report, scriptedModel } from "./support/fakes.js";

const limits = { maxModelCalls: 2, maxTokens: 1000, maxToolChars: 100 };

describe("investigate", () => {
  it("runs tools, truncates their output and returns the report", async () => {
    const { model, histories } = scriptedModel([[call("logs")], [report("c1")]]);
    const result = await investigate(model, [logsTool], "alert");
    expect(result).toMatchObject({ modelCalls: 2, tokens: 20, report: { cause: "bad deploy" } });
    const response = histories[1]?.at(-1)?.parts[0]?.functionResponse?.response;
    expect(response?.result).toHaveLength(4000);
  });

  it("rejects evidence that cites a call which never happened", async () => {
    const { model, histories } = scriptedModel([[report("c9")], [call("logs")], [report("c1")]]);
    expect((await investigate(model, [logsTool], "alert")).modelCalls).toBe(3);
    expect(JSON.stringify(histories[1]?.at(-1))).toContain("valid ids are");
  });

  it("does not accept a failed call as evidence", async () => {
    const broken: Tool = {
      name: "broken",
      description: "",
      run: async () => Promise.reject(new Error("down")),
    };
    const { model } = scriptedModel([
      [call("broken")],
      [report("c1")],
      [call("logs")],
      [report("c2")],
    ]);
    expect((await investigate(model, [broken, logsTool], "alert")).modelCalls).toBe(4);
  });

  it("offers only the report tool on the last turn, and requires it", async () => {
    const { model, offered } = scriptedModel([[call("logs")], [report("c1")]]);
    await investigate(model, [logsTool], "alert", { limits });
    expect(offered[1]).toEqual({ tools: ["submit_report"], mustCall: "submit_report" });
  });

  it("stops at the model call limit", async () => {
    const { model } = scriptedModel([]);
    await expect(investigate(model, [], "alert", { limits })).rejects.toThrow("2 model calls");
  });

  it("asks for a report when tokens run out, and says so if none comes", async () => {
    const { model, offered } = scriptedModel([[call("logs")], [call("logs")]], 2000);
    const error = investigate(model, [logsTool], "alert", {
      limits: { ...limits, maxModelCalls: 8 },
    });
    await expect(error).rejects.toThrow(AgentGaveUp);
    await expect(error).rejects.toThrow("token limit");
    expect(offered).toHaveLength(2);
    expect(offered[1]?.mustCall).toBe("submit_report");
  });
});
