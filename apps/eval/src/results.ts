import { mkdir, writeFile } from "node:fs/promises";
import type { Result } from "@oncall/agent/investigate";
import type { Score } from "./score.js";

export type Outcome =
  | {
      kind: "scored";
      score: Score;
      report: Result["report"];
      calls: number;
      tokens: number;
      seconds: number;
    }
  | { kind: "gave_up"; message: string }
  | { kind: "error"; message: string };

export type Row = { scenario: string; run: number } & Outcome;

export const TABLE_HEADER =
  "scenario             category service evidence action  calls  tokens  time";

export function formatRow(row: Row): string {
  const name = row.scenario.padEnd(20);
  if (row.kind === "gave_up") return `${name} FAIL  ${row.message}`;
  if (row.kind === "error") return `${name} ERROR ${row.message}`;
  const mark = (ok: boolean) => (ok ? "ok " : "NO ");
  const { score } = row;
  return (
    `${name} ${mark(score.category)}      ${mark(score.service)}     ` +
    `${mark(score.evidence)}      ${mark(score.action)}     ` +
    `${String(row.calls).padEnd(6)} ${String(row.tokens).padEnd(7)} ${row.seconds}s`
  );
}

export function summarise(rows: Row[]) {
  const errors = rows.filter((row) => row.kind === "error").length;
  const passed = rows.filter((row) => row.kind === "scored" && row.score.passed).length;
  return { passed, scored: rows.length - errors, errors };
}

/** Rewritten after every run, so that nothing paid for with quota can be lost. */
export class ResultsFile {
  readonly rows: Row[] = [];
  readonly path: URL;

  constructor(
    private readonly directory: URL,
    private readonly details: { model: string; runs: number },
  ) {
    this.path = new URL(`${new Date().toISOString().replaceAll(":", "-")}.json`, directory);
  }

  async add(row: Row): Promise<void> {
    this.rows.push(row);
    await this.save();
  }

  async save(): Promise<void> {
    await mkdir(this.directory, { recursive: true });
    const content = { ...this.details, ...summarise(this.rows), rows: this.rows };
    await writeFile(this.path, JSON.stringify(content, null, 2));
  }
}
