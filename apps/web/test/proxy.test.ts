import { describe, expect, it } from "vitest";
import { apiPath, connectPath } from "../src/lib/api.js";
import { localHost } from "../src/lib/local-host.js";
import { clientAddress } from "../src/lib/client-address.js";
import { readLimited } from "../src/lib/read-limited.js";
import { returnTo } from "../src/lib/return-to.js";
import { sameOrigin } from "../src/lib/same-origin.js";
import { viewerLimit } from "../src/lib/viewer-limit.js";

describe("the proxy", () => {
  it("passes on the live views and the operator's commands, and nothing else", () => {
    expect(apiPath("GET", ["events"])).toBe("/incidents/events");
    expect(apiPath("GET", ["12", "events"])).toBe("/incidents/12/events");
    expect(apiPath("POST", ["12", "actions"])).toBe("/incidents/12/actions");
    expect(apiPath("POST", ["12", "rating"])).toBe("/incidents/12/rating");
    for (const path of [[], ["12"], ["..", "events"], ["12", "events", "x"], ["01", "events"]]) {
      expect(apiPath("GET", path)).toBeNull();
    }
    for (const path of [["events"], ["12", "events"], ["webhooks", "actions"]]) {
      expect(apiPath("POST", path)).toBeNull();
    }
  });

  it("passes on what the connect page sends, and nothing else", () => {
    expect(connectPath("PUT", ["settings"])).toBe("/connect/settings");
    expect(connectPath("DELETE", ["uploads", "api log.txt"])).toBe(
      "/connect/uploads/api%20log.txt",
    );
    for (const path of [["details"], ["..", "session"], ["uploads", ".."], ["webhooks", "app"]]) {
      expect(connectPath("POST", path)).toBeNull();
      expect(connectPath("DELETE", path)).toBeNull();
    }
  });

  it("changes settings only for someone who asks for this computer by name", () => {
    const at = (host: string) => localHost(new Request("http://x", { headers: { host } }));
    for (const host of ["localhost:4130", "127.0.0.1:4130", "[::1]:4130"])
      expect(at(host)).toBe(true);
    for (const host of ["attacker.example", "localhost.attacker.example"]) {
      expect(at(host)).toBe(false);
    }
  });

  it("accepts changes only from its own pages", () => {
    const from = (origin?: string) =>
      sameOrigin(
        new Request("http://app.test/api", {
          headers: { host: "app.test", ...(origin ? { origin } : {}) },
        }),
      );
    expect(from("http://app.test")).toBe(true);
    for (const origin of [undefined, "http://evil.test", "null"]) expect(from(origin)).toBe(false);
  });

  it("returns only to a page of its own after signing in", () => {
    expect(returnTo("/incidents/3")).toBe("/incidents/3");
    for (const next of ["//evil.test", "https://evil.test", "/api/session", undefined]) {
      expect(returnTo(next)).toBe("/");
    }
  });

  it("refuses a large body, and names the client by the nearest proxy's word", async () => {
    const post = (body: string, headers = {}) =>
      new Request("http://app.test/api", { method: "POST", body, headers });
    expect(await readLimited(post("ok"))).toBe("ok");
    expect(await readLimited(post("x".repeat(20_000)))).toBeNull();
    expect(clientAddress(post("", { "x-forwarded-for": "6.6.6.6, 10.0.0.1" }))).toBe("10.0.0.1");
    expect(clientAddress(post(""))).toBe("unknown");
  });

  it("has room for only so many live views, overall and per client", () => {
    const take = viewerLimit({ total: 3, perClient: 2 });
    const first = take("a")!;
    expect(take("a")).not.toBeNull();
    expect(take("a")).toBeNull();
    expect(take("b")).not.toBeNull();
    expect(take("c")).toBeNull();
    first();
    first();
    expect(take("c")).not.toBeNull();
    expect(take("d")).toBeNull();
  });
});
