import type { Result, Source } from "../investigate.js";
import type { Scenario } from "./scenarios.js";

export interface Score {
  category: boolean;
  service: boolean;
  evidence: boolean;
  action: boolean;
  passed: boolean;
}

/** Does this tool call show what the scenario expects? */
function shows(source: Source | undefined, proof: RegExp): boolean {
  if (!source || source.output === "[]") return false;
  if (proof.test(source.output)) return true;
  // Aggregating a metric drops its name from the result, so the query says what was measured.
  const empty = source.output.includes('"series":[]');
  return source.tool === "query_metrics" && !empty && proof.test(String(source.args.promql));
}

/** Plain comparisons against the injected fault, so scoring needs no second model. */
export function score(scenario: Scenario, { report, sources }: Result): Score {
  const marks = {
    category: report.category === scenario.category,
    service: report.service === scenario.service,
    evidence: report.evidence.some((item) => shows(sources[item.call], scenario.proof)),
    action: scenario.actions.includes(report.action),
  };
  return { ...marks, passed: Object.values(marks).every(Boolean) };
}
