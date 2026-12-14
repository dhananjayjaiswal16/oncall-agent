import { describe, expect, it } from "vitest";
import { loadWorkerConfig } from "../src/config.js";

const env = { DATABASE_URL: "postgres://x", REDIS_URL: "redis://x" };

describe("loadWorkerConfig", () => {
  it("has defaults and refuses a limit the queue cannot enforce", () => {
    expect(loadWorkerConfig(env)).toMatchObject({ settleMs: 20_000, investigationsPerHour: 6 });
    expect(() => loadWorkerConfig({ ...env, MAX_INVESTIGATIONS_PER_HOUR: "0" })).toThrow(
      "at least 1",
    );
  });

  it("names the variable that is wrong or missing", () => {
    expect(() => loadWorkerConfig({ ...env, INVESTIGATE_DELAY_MS: "20s" })).toThrow(
      "INVESTIGATE_DELAY_MS",
    );
    expect(() => loadWorkerConfig({ REDIS_URL: "redis://x" })).toThrow("DATABASE_URL");
  });
});
