import { describe, expect, it } from "vitest";
import { eventsPath } from "../src/lib/api.js";

describe("the proxy", () => {
  it("passes on the live views and nothing else", () => {
    expect(eventsPath(["events"])).toBe("/incidents/events");
    expect(eventsPath(["12", "events"])).toBe("/incidents/12/events");
    for (const path of [
      [],
      ["12"],
      ["..", "events"],
      ["12", "events", "x"],
      ["a", "events"],
      ["01", "events"],
    ]) {
      expect(eventsPath(path)).toBeNull();
    }
  });
});
