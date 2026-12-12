import type { ToolDeclaration } from "../model.js";

export interface Tool extends ToolDeclaration {
  run(args: Record<string, unknown>): Promise<unknown>;
}

export const clamp = (value: unknown, fallback: number, max: number) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), max) : fallback;
};
