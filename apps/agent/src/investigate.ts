import { AgentGaveUp } from "./errors.js";
import { DEFAULT_LIMITS, type Limits } from "./limits.js";
import type { Content, Model, Part } from "./model.js";
import { SHOP_PROFILE, type Profile } from "./profile.js";
import { LAST_TURN, NO_TOOL_CALLED } from "./prompt.js";
import type { Report } from "./report.js";
import { runTool, type Source, type Step } from "./run-tool.js";
import type { Tool } from "./tools/tool.js";

export type { Source, Step } from "./run-tool.js";

export interface Result {
  report: Report;
  sources: Record<string, Source>;
  modelCalls: number;
  tokens: number;
}

export interface InvestigateOptions {
  onStep?: (step: Step) => void | Promise<void>;
  limits?: Limits;
  profile?: Profile;
}

export async function investigate(
  model: Model,
  tools: Tool[],
  alert: string,
  { onStep, limits = DEFAULT_LIMITS, profile = SHOP_PROFILE }: InvestigateOptions = {},
): Promise<Result> {
  const { tool: reportTool, check } = profile.reporter;
  const declarations = [
    ...tools.map(({ name, description, parameters }) => ({ name, description, parameters })),
    reportTool,
  ];
  const system = `${profile.system}\nYou have at most ${limits.maxModelCalls} turns.`;
  const history: Content[] = [{ role: "user", parts: [{ text: `${profile.subject}: ${alert}` }] }];
  const sources: Record<string, Source> = {};
  let callCount = 0;
  let tokens = 0;

  for (let modelCalls = 1; modelCalls <= limits.maxModelCalls; modelCalls++) {
    // Make the agent conclude while it still can, instead of searching until it is cut off.
    const outOfTokens = tokens > limits.maxTokens * 0.8;
    const last = outOfTokens || modelCalls === limits.maxModelCalls;
    if (last) history.at(-1)!.parts.push({ text: LAST_TURN });

    const reply = last
      ? await model.generate(system, history, [reportTool], reportTool.name)
      : await model.generate(system, history, declarations);
    tokens += reply.tokens;
    history.push(reply.content);

    const responses: Part[] = [];
    for (const { functionCall } of reply.content.parts) {
      if (!functionCall) continue;
      const { id, name, args = {} } = functionCall;
      let response: Record<string, unknown>;

      if (name === reportTool.name) {
        const checked = check(args, new Set(Object.keys(sources)));
        if (checked.ok) return { report: checked.report, sources, modelCalls, tokens };
        response = { error: checked.problem };
      } else {
        const step = await runTool(tools, `c${++callCount}`, name, args, limits.maxToolChars);
        const { call, output, failed } = step;
        if (!failed) sources[call] = { tool: name, args, output };
        response = failed ? { call, error: output } : { call, result: output };
        await onStep?.(step);
      }
      responses.push({ functionResponse: { id, name, response } });
    }

    if (last) {
      if (outOfTokens) throw new AgentGaveUp(`token limit reached (${tokens})`);
      break;
    }
    history.push({
      role: "user",
      parts: responses.length ? responses : [{ text: NO_TOOL_CALLED }],
    });
  }
  throw new AgentGaveUp(`no acceptable report within ${limits.maxModelCalls} model calls`);
}
