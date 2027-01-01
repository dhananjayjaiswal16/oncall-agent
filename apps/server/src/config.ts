import { requiredVar, wholeNumber, type Env } from "@oncall/agent/env";

export function loadServerConfig(env: Env) {
  return {
    databaseUrl: requiredVar(env, "DATABASE_URL"),
    redisUrl: requiredVar(env, "REDIS_URL"),
    settleMs: wholeNumber(env, "INVESTIGATE_DELAY_MS", 20_000),
  };
}

export function loadSetupConfig(env: Env) {
  return {
    databaseUrl: requiredVar(env, "DATABASE_URL"),
    passwords: {
      oncall_api: requiredVar(env, "API_DB_PASSWORD"),
      oncall_worker: requiredVar(env, "WORKER_DB_PASSWORD"),
      oncall_runner: requiredVar(env, "RUNNER_DB_PASSWORD"),
    },
  };
}

export function loadApiConfig(env: Env) {
  return {
    ...loadServerConfig(env),
    port: wholeNumber(env, "PORT", 8080),
    // Whether the operator can connect an application of their own. Never on a public server: it
    // makes the server call addresses that are typed into a page.
    connect:
      env.CONNECT_APPS === "on"
        ? { dockerUrl: env.DOCKER_PROXY_URL || undefined, hasEnvKey: env.HAS_GEMINI_KEY === "yes" }
        : undefined,
    // Empty means approvals are switched off.
    operatorPassword: env.OPERATOR_PASSWORD || undefined,
    // Whether visitors may switch on a prepared fault, and where the services for that are.
    demoShop:
      env.DEMO_FAULTS === "on"
        ? {
            orders: requiredVar(env, "ORDERS_URL"),
            inventory: requiredVar(env, "INVENTORY_URL"),
          }
        : undefined,
  };
}

export function loadRunnerConfig(env: Env) {
  return {
    databaseUrl: requiredVar(env, "DATABASE_URL"),
    redisUrl: requiredVar(env, "REDIS_URL"),
    actionToken: requiredVar(env, "ACTION_TOKEN"),
    shopUrls: {
      gateway: requiredVar(env, "GATEWAY_URL"),
      orders: requiredVar(env, "ORDERS_URL"),
      inventory: requiredVar(env, "INVENTORY_URL"),
    },
  };
}

export function loadWorkerConfig(env: Env) {
  const investigationsPerHour = wholeNumber(env, "MAX_INVESTIGATIONS_PER_HOUR", 6);
  // The queue's limiter cannot express zero: it would still let the first job through.
  if (investigationsPerHour === 0) {
    throw new Error("MAX_INVESTIGATIONS_PER_HOUR must be at least 1; to stop, stop the worker");
  }
  return { ...loadServerConfig(env), investigationsPerHour };
}
