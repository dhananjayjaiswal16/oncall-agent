import { z } from "zod";
import type { ToolDeclaration } from "./model.js";
import { SHOP_SERVICES } from "./services.js";

export const CATEGORIES = [
  "bad_deploy",
  "config_error",
  "connection_leak",
  "memory_leak",
  "slow_query",
  "slow_dependency",
  "disk_full",
  "traffic_increase",
  "no_problem",
  "other",
] as const;
export const ACTIONS = [
  "rollback",
  "revert_config",
  "restart",
  "scale",
  "investigate",
  "none",
] as const;

const ACTION_GUIDE =
  "The safest useful next step. rollback: undo a deployment. revert_config: undo a " +
  "configuration change. restart: restart a process to free what it holds. scale: add " +
  "capacity, only for real extra demand; more capacity does not fix a leak or a bug. " +
  "investigate: something is wrong and a person has to look further or fix it, " +
  "including an outside dependency or a full disk. none: only when nothing is wrong.";

const text = (problem: string) => z.string({ error: problem }).min(1, problem);
const choice = <T extends readonly [string, ...string[]]>(values: T, field: string) =>
  z.enum(values, { error: `${field} is not one of the choices` });

/** The single definition of a report: its type, what the model is told and what is accepted. */
export const reportSchema = z.object({
  cause: text("cause is missing"),
  category: choice(CATEGORIES, "category"),
  service: choice([...SHOP_SERVICES, "none"], "service").describe(
    "Where the problem starts, or none",
  ),
  action: choice(ACTIONS, "action").describe(ACTION_GUIDE),
  evidence: z
    .array(
      z.object({
        call: z.string({ error: "every evidence item needs a call id" }),
        finding: text("every evidence item needs a finding"),
      }),
      { error: "evidence is empty" },
    )
    .min(1, "evidence is empty"),
  confidence: z.enum(["low", "medium", "high"], {
    error: "confidence must be low, medium or high",
  }),
  suggestedAction: z.string({ error: "suggestedAction is missing" }),
});

export type Report = z.infer<typeof reportSchema>;

/** Keywords that the model API rejects or does not need. */
const UNSUPPORTED = new Set(["$schema", "additionalProperties", "minLength", "minItems"]);

const parameters = JSON.parse(
  JSON.stringify(z.toJSONSchema(reportSchema), (key, value: unknown) =>
    UNSUPPORTED.has(key) ? undefined : value,
  ),
) as Record<string, unknown>;

export const REPORT_TOOL: ToolDeclaration = {
  name: "submit_report",
  description: "Finish the investigation with your conclusion.",
  parameters,
};

export type Checked = { ok: true; report: Report } | { ok: false; problem: string };

export function checkReport(args: unknown, calls: ReadonlySet<string>): Checked {
  const parsed = reportSchema.safeParse(args);
  if (!parsed.success) return { ok: false, problem: parsed.error.issues[0]!.message };
  if (parsed.data.evidence.some((item) => !calls.has(item.call))) {
    const valid = [...calls].join(", ");
    return { ok: false, problem: `evidence must cite successful calls; valid ids are ${valid}` };
  }
  return { ok: true, report: parsed.data };
}
