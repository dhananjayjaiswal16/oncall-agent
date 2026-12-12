import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Content, Model, Part } from "../../src/model.js";
import type { Tool } from "../../src/tools/tool.js";

export const call = (name: string, args: Record<string, unknown> = {}): Part => ({
  functionCall: { name, args },
});

export const REPORT = {
  cause: "bad deploy",
  category: "bad_deploy",
  service: "orders",
  action: "rollback",
  evidence: [{ call: "c1", finding: "errors" }],
  confidence: "high",
  suggestedAction: "roll back",
};

export const report = (id: string) =>
  call("submit_report", { ...REPORT, evidence: [{ call: id, finding: "errors" }] });

/** Replies with one scripted turn per request, and records what it was asked. */
export function scriptedModel(turns: Part[][], tokensPerTurn = 10) {
  const histories: Content[][] = [];
  const offered: { tools: string[]; mustCall: string | undefined }[] = [];
  const model: Model = {
    async generate(_system, history, tools, mustCall) {
      histories.push(structuredClone(history));
      offered.push({ tools: tools.map((tool) => tool.name), mustCall });
      const parts = turns[histories.length - 1] ?? [];
      return { content: { role: "model", parts }, tokens: tokensPerTurn };
    },
  };
  return { model, histories, offered };
}

export const logsTool: Tool = {
  name: "logs",
  description: "",
  run: async () => "x".repeat(10_000),
};

export const newUsageFile = async () =>
  join(await mkdtemp(join(tmpdir(), "budget-")), "usage.json");
