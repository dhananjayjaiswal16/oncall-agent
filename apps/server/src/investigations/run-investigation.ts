import { PermanentFailure } from "@oncall/agent/errors";
import { investigate } from "@oncall/agent/investigate";
import { AttemptSuperseded, type Attempts } from "../incidents/attempts.js";
import type { Prepare } from "./investigator.js";
import { retry } from "./retry.js";

const MAX_ALERT_CHARS = 4000;

export interface InvestigationDependencies {
  attempts: Attempts;
  prepare: Prepare;
  maxTries: number;
  saveRetryMs?: number;
}

/** Investigates one incident. Throws only when trying again later could help. */
export async function runInvestigation(
  { attempts, prepare, maxTries, saveRetryMs = 2000 }: InvestigationDependencies,
  id: number,
): Promise<void> {
  const claim = await attempts.claim(id, maxTries);
  if (!claim) return;
  const { attempt } = claim;
  // What the model said has been paid for, so a passing database problem must not lose it.
  const save = (write: () => Promise<void>) =>
    retry(write, {
      attempts: 5,
      delayMs: saveRetryMs,
      giveUpOn: (error) => error instanceof AttemptSuperseded,
    });

  try {
    const alert = JSON.stringify(claim.alerts).slice(0, MAX_ALERT_CHARS);
    const { model, tools, profile } = await prepare(claim.source);
    const result = await investigate(model, tools, alert, {
      profile,
      onStep: (step) => save(() => attempts.addStep(id, attempt, step)),
    });
    await save(() => attempts.complete(id, attempt, result));
  } catch (error) {
    if (error instanceof AttemptSuperseded) return;
    if (!(error instanceof PermanentFailure) && claim.tries < maxTries) throw error;
    await save(() => attempts.fail(id, attempt, (error as Error).message));
  }
}
