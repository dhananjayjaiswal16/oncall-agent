import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { isFaultName, type FaultState } from "./faults.js";

/**
 * A restart ends only what lived in the process. A bad release or a full disk is still there
 * afterwards, so those faults are written down before exiting and switched on again at start.
 */
export function carryOver(faults: FaultState, file: string | undefined) {
  if (file && existsSync(file)) {
    const names = JSON.parse(readFileSync(file, "utf8")) as string[];
    for (const name of names) if (isFaultName(name)) faults.enable(name);
    rmSync(file);
  }
  return () => {
    if (file) writeFileSync(file, JSON.stringify(faults.list()));
  };
}
