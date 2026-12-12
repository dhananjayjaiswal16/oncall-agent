import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import type { Tool } from "./tool.js";

export const readRunbook = (directory: string): Tool => ({
  name: "read_runbook",
  description: "Read a runbook. Call without a name to list the runbooks.",
  parameters: { type: "object", properties: { name: { type: "string" } } },
  run: async ({ name }) => {
    const names = (await readdir(directory)).filter((file) => file.endsWith(".md"));
    if (!name) return names;
    // Only exact file names from the directory, so a path cannot escape it.
    const found = names.find((file) => file === name);
    if (!found) throw new Error("no such runbook");
    return readFile(join(directory, found), "utf8");
  },
});
