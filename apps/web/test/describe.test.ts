import { describe, expect, it } from "vitest";
import { describeStep, elapsed, outcome, readable } from "../src/lib/describe.js";
import { summary } from "./support/incidents.js";

describe("wording", () => {
  it("says what each check did", () => {
    expect(describeStep("search_logs", { service: "orders", contains: "discount" })).toEqual({
      title: "Searched the orders logs",
      code: "discount",
    });
    expect(describeStep("query_metrics", { promql: "up" })).toMatchObject({ code: "up" });
    expect(describeStep("read_runbook", {}).title).toBe("Listed the runbooks");
    expect(describeStep("made_up", {}).title).toBe("Used made_up");
  });

  it("says where an incident stands", () => {
    expect(outcome(summary({ status: "open" }))).toBe("Waiting for the agent");
    expect(outcome(summary({ status: "investigating", attempts: 2 }))).toContain("attempt 2");
    expect(outcome(summary({ status: "failed", failure: "gave up" }))).toBe("gave up");
  });

  it("counts time from the alert", () => {
    const from = "2027-01-01T10:00:00.000Z";
    expect(elapsed(from, "2027-01-01T10:00:47.000Z")).toBe("+47 s");
    expect(elapsed(from, "2027-01-01T10:03:05.000Z")).toBe("+3 min 5 s");
    expect(elapsed(from, "2027-01-01T11:02:00.000Z")).toBe("+1 h 2 min");
    expect(elapsed(from, "2027-01-01T09:00:00.000Z")).toBe("+0 s");
  });

  it("shows output that is not whole JSON as it is", () => {
    expect(readable('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(readable('[{"a": …[truncated]')).toBe('[{"a": …[truncated]');
  });
});
