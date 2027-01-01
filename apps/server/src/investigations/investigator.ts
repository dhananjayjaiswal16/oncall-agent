import { existsSync } from "node:fs";
import { createBudget, createModel, createShopTools } from "@oncall/agent/agent";
import type { AgentSettings } from "@oncall/agent/config";
import { PermanentFailure } from "@oncall/agent/errors";
import type { Model } from "@oncall/agent/model";
import { appProfile, SHOP_PROFILE, type Profile } from "@oncall/agent/profile";
import type { Tool } from "@oncall/agent/tools";
import { appTools, type SourceOptions } from "../connect/app-sources.js";
import type { ConnectStore } from "../connect/connect-store.js";
import type { Source } from "../incidents/incident.js";

/** Everything one investigation works with. */
export interface Investigator {
  model: Model;
  tools: Tool[];
  profile: Profile;
}

export type Prepare = (source: Source) => Promise<Investigator>;

/** Nothing will change until the operator changes it. */
export class NotSetUp extends PermanentFailure {}

export interface InvestigatorOptions {
  settings: AgentSettings;
  store: ConnectStore;
  envKey: string | undefined;
  dockerUrl: string | undefined;
}

/** Reads the settings for each investigation, so that a change needs no restart. */
export function investigators({ settings, store, envKey, dockerUrl }: InvestigatorOptions): {
  prepare: Prepare;
  budget: ReturnType<typeof createBudget>;
} {
  const budget = createBudget(settings);
  const shop = createShopTools(settings);
  const sources: SourceOptions = { dockerUrl, inContainer: existsSync("/.dockerenv") };
  // One per key, so that the pause between requests holds across investigations.
  let cached: { key: string; model: Model } | undefined;

  const prepare: Prepare = async (source) => {
    const connection = await store.read();
    const key = connection.geminiKey ?? envKey;
    if (!key) throw new NotSetUp("there is no Gemini API key yet: add one under Connect your app");
    if (cached?.key !== key) cached = { key, model: createModel(settings, key, budget) };
    const { model } = cached;

    if (source === "demo") return { model, tools: shop.tools, profile: SHOP_PROFILE };
    try {
      const { tools, services } = await appTools(connection.settings, store, sources);
      return { model, tools, profile: appProfile(connection.settings.description, services) };
    } catch (error) {
      throw new NotSetUp((error as Error).message);
    }
  };
  return { prepare, budget };
}
