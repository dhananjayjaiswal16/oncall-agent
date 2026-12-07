import { fileURLToPath } from "node:url";
import { DailyBudget, defaultLimits, parseDailyCap } from "./budget.js";
import { Gemini } from "./gemini.js";
import { createTools } from "./tools.js";

/** Builds the model, its request budget and the tools from the environment. */
export function setup() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error("GEMINI_API_KEY is not set. Put it in .env at the repo root.");

  const modelName = process.env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const limits = defaultLimits(modelName);
  const root = new URL("../../../", import.meta.url);
  const budget = new DailyBudget(
    // One file for the host and the worker container, so that they share one cap.
    process.env.USAGE_FILE || fileURLToPath(new URL(".data/usage/usage.json", root)),
    modelName,
    parseDailyCap(process.env.GEMINI_DAILY_BUDGET, limits.perDay),
  );
  const model = new Gemini({
    apiKey,
    model: modelName,
    minIntervalMs: limits.minIntervalMs,
    baseUrl: process.env.GEMINI_BASE_URL || undefined,
    beforeRequest: () => budget.take(),
  });
  const tools = createTools({
    prometheusUrl: process.env.PROMETHEUS_URL ?? "http://127.0.0.1:4191",
    lokiUrl: process.env.LOKI_URL ?? "http://127.0.0.1:4110",
    runbookDir: fileURLToPath(new URL("runbooks", root)),
  });
  return { modelName, model, budget, tools, root };
}
