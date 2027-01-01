import { appPrompt, SYSTEM_PROMPT } from "./prompt.js";
import { reporter, type Reporter } from "./report.js";
import { SHOP_SERVICES } from "./services.js";

/** What differs between the systems that can be investigated. */
export interface Profile {
  system: string;
  /** How the first message introduces what is to be investigated. */
  subject: string;
  reporter: Reporter;
}

export const SHOP_PROFILE: Profile = {
  system: SYSTEM_PROMPT,
  subject: "Alert",
  reporter: reporter(SHOP_SERVICES),
};

export const appProfile = (description: string, services: readonly string[]): Profile => ({
  system: appPrompt(description),
  subject: "Reported problem",
  reporter: reporter(services),
});
