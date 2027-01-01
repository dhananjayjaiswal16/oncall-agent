import { describe, expect, it } from "vitest";
import { SHOP_PROFILE } from "../src/profile.js";
import { REPORT } from "./support/fakes.js";

const { check: checkReport, tool: REPORT_TOOL } = SHOP_PROFILE.reporter;
const calls = new Set(["c1"]);
const problem = (change: object) => {
  const checked = checkReport({ ...REPORT, ...change }, calls);
  return checked.ok ? undefined : checked.problem;
};

describe("checkReport", () => {
  it("accepts a complete report and drops unknown fields", () => {
    const checked = checkReport({ ...REPORT, extra: 1 }, calls);
    expect(checked).toEqual({ ok: true, report: REPORT });
  });

  it.each([
    [{ cause: "" }, "cause is missing"],
    [{ category: "nope" }, "category is not one of the choices"],
    [{ service: "db" }, "service is not one of the choices"],
    [{ action: "delete" }, "action is not one of the choices"],
    [{ confidence: "sure" }, "confidence must be low, medium or high"],
    [{ evidence: [] }, "evidence is empty"],
    [{ evidence: [{ call: "c1" }] }, "every evidence item needs a finding"],
    [{ suggestedAction: 3 }, "suggestedAction is missing"],
  ])("tells the model what is wrong with %o", (change, message) => {
    expect(problem(change)).toBe(message);
  });
});

describe("the report tool", () => {
  it("describes the same fields to the model as are accepted", () => {
    const { properties, required } = REPORT_TOOL.parameters as {
      properties: Record<string, unknown>;
      required: string[];
    };
    expect(required).toEqual(Object.keys(REPORT));
    expect(properties.cause).toEqual({ type: "string" });
    expect(properties.confidence).toEqual({ type: "string", enum: ["low", "medium", "high"] });
    expect(properties.evidence).toEqual({
      type: "array",
      items: {
        type: "object",
        properties: { call: { type: "string" }, finding: { type: "string" } },
        required: ["call", "finding"],
      },
    });
    expect(JSON.stringify(REPORT_TOOL.parameters)).not.toMatch(/\$schema|additionalProperties/);
  });
});
