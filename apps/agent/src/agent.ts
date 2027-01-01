import { DailyBudget } from "./budget.js";
import { Loki } from "./clients/loki.js";
import { Prometheus } from "./clients/prometheus.js";
import type { AgentConfig, AgentSettings } from "./config.js";
import { Gemini } from "./gemini.js";
import { createTools } from "./tools/index.js";

export const createBudget = ({ usageFile, model, dailyCap }: AgentSettings) =>
  new DailyBudget(usageFile, model, dailyCap);

export const createModel = (config: AgentSettings, apiKey: string, budget: DailyBudget) =>
  new Gemini({
    apiKey,
    model: config.model,
    baseUrl: config.baseUrl,
    minIntervalMs: config.minIntervalMs,
    beforeRequest: () => budget.take(),
  });

/** The tools for the demo shop. */
export function createShopTools(config: AgentSettings) {
  const prometheus = new Prometheus(config.prometheusUrl);
  const tools = createTools({
    prometheus,
    loki: new Loki(config.lokiUrl),
    runbookDir: config.runbookDir,
  });
  return { prometheus, tools };
}

export function createAgent(config: AgentConfig) {
  const budget = createBudget(config);
  const model = createModel(config, config.apiKey, budget);
  return { modelName: config.model, model, budget, ...createShopTools(config) };
}
