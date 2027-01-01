import { fileURLToPath } from "node:url";
import { defaultLimits } from "./budget.js";
import { requiredVar, wholeNumber, type Env } from "./env.js";

export const REPO_ROOT = new URL("../../../", import.meta.url);

/** Everything but the key, which a connected setup may only get later. */
export function loadAgentSettings(env: Env) {
  const model = env.GEMINI_MODEL || "gemini-3.5-flash-lite";
  const limits = defaultLimits(model);
  return {
    model,
    baseUrl: env.GEMINI_BASE_URL || undefined,
    dailyCap: wholeNumber(env, "GEMINI_DAILY_BUDGET", limits.perDay),
    minIntervalMs: limits.minIntervalMs,
    // One file for the host and the worker container, so that they share one cap.
    usageFile: env.USAGE_FILE || fileURLToPath(new URL(".data/usage/usage.json", REPO_ROOT)),
    prometheusUrl: env.PROMETHEUS_URL || "http://127.0.0.1:4191",
    lokiUrl: env.LOKI_URL || "http://127.0.0.1:4110",
    runbookDir: fileURLToPath(new URL("runbooks", REPO_ROOT)),
  };
}

export function loadAgentConfig(env: Env) {
  return { ...loadAgentSettings(env), apiKey: requiredVar(env, "GEMINI_API_KEY") };
}

export type AgentSettings = ReturnType<typeof loadAgentSettings>;
export type AgentConfig = ReturnType<typeof loadAgentConfig>;
