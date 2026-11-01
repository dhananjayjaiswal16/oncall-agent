import { describe, expect, it } from "vitest";
import { FaultState, isFaultName } from "../src/faults.js";

describe("FaultState", () => {
  it("only accepts faults that belong to its service", () => {
    const state = new FaultState("orders");
    expect(state.enable("bad-deploy")).toBe(true);
    expect(state.enable("dependency-timeout")).toBe(false);
    expect(state.list()).toEqual(["bad-deploy"]);
  });

  it("rejects unknown names, including object prototype keys", () => {
    expect(isFaultName("toString")).toBe(false);
    expect(isFaultName("nope")).toBe(false);
  });
});
