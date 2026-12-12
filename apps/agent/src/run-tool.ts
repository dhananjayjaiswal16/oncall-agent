import type { Tool } from "./tools/tool.js";

export interface Source {
  tool: string;
  args: Record<string, unknown>;
  output: string;
}

export interface Step extends Source {
  call: string;
  failed: boolean;
}

function truncate(output: string, max: number): string {
  if (output.length <= max) return output;
  const marker = " …[truncated: ask a narrower question to see the rest]";
  return output.slice(0, Math.max(0, max - marker.length)) + marker;
}

/** A failing tool is something the model should hear about, not an error of the program. */
export async function runTool(
  tools: Tool[],
  call: string,
  name: string,
  args: Record<string, unknown>,
  maxChars: number,
): Promise<Step> {
  try {
    const tool = tools.find((candidate) => candidate.name === name);
    if (!tool) throw new Error(`unknown tool ${name}`);
    const output = truncate(JSON.stringify(await tool.run(args)), maxChars);
    return { call, tool: name, args, output, failed: false };
  } catch (error) {
    return { call, tool: name, args, output: String(error), failed: true };
  }
}
