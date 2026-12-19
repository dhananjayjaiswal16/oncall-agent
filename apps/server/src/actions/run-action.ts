import { retry } from "../investigations/retry.js";
import type { ActionStore } from "./action-store.js";
import type { ShopControl } from "./shop-control.js";

export interface ActionDependencies {
  store: Pick<ActionStore, "claim" | "finish">;
  control: ShopControl;
  saveRetryMs?: number;
}

/** Carries out one approved action, once. A failure is recorded, never retried. */
export async function runAction(
  { store, control, saveRetryMs = 1000 }: ActionDependencies,
  id: number,
): Promise<void> {
  const action = await store.claim(id);
  if (!action) return;

  const result = await control.apply(action.kind, action.service).then(
    ({ changed, detail }) => ({ status: changed ? "succeeded" : "failed", detail }) as const,
    (error: Error) => ({ status: "failed", detail: error.message }) as const,
  );
  await retry(() => store.finish(id, result.status, result.detail), {
    attempts: 5,
    delayMs: saveRetryMs,
  });
}
