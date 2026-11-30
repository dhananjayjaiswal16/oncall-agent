import type { Result } from "../investigate.js";
import type { Scenario } from "./scenarios.js";

export interface Score {
  category: boolean;
  service: boolean;
  evidence: boolean;
  action: boolean;
  passed: boolean;
}

/** Plain comparisons against the injected fault, so scoring needs no second model. */
export function score(scenario: Scenario, { report, outputs }: Result): Score {
  const marks = {
    category: report.category === scenario.category,
    service: report.service === scenario.service,
    evidence: report.evidence.some((item) => scenario.proof.test(outputs[item.call] ?? "")),
    action: scenario.actions.includes(report.action),
  };
  return { ...marks, passed: Object.values(marks).every(Boolean) };
}
