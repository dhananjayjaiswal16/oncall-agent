import { DailyBudget } from "./budget.js";
import { Loki } from "./clients/loki.js";
import { Prometheus } from "./clients/prometheus.js";
import type { AgentConfig } from "./config.js";
import { Gemini } from "./gemini.js";
import { createTools } from "./tools/index.js";

export function createAgent(config: AgentConfig) {
  const budget = new DailyBudget(config.usageFile, config.model, config.dailyCap);
  const model = new Gemini({
    apiKey: config.apiKey,
    model: config.model,
    baseUrl: config.baseUrl,
    minIntervalMs: config.minIntervalMs,
    beforeRequest: () => budget.take(),
  });
  const prometheus = new Prometheus(config.prometheusUrl);
  const tools = createTools({
    prometheus,
    loki: new Loki(config.lokiUrl),
    runbookDir: config.runbookDir,
  });
  return { modelName: config.model, model, budget, tools, prometheus };
}
