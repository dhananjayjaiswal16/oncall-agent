import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { REMEDIES as SHOP_REMEDIES } from "../../demo-shop/src/faults.js";
import { proposalFor, REMEDIES, type Proposal } from "../src/actions/action.js";
import { ActionStore } from "../src/actions/action-store.js";
import { runAction } from "../src/actions/run-action.js";
import { HttpShopControl } from "../src/actions/shop-control.js";
import { Sessions, SignInRefused } from "../src/auth/sessions.js";
import { IncidentQueries } from "../src/incidents/incident-queries.js";
import { testDatabase } from "./support/database.js";

const db = testDatabase();
const store = new ActionStore(db);
const seen: Proposal = { kind: "rollback", service: "orders", attempt: 1 };
const report = { action: "rollback", service: "orders" };

async function approved() {
  await db.query(
    "INSERT INTO incident (title, status, attempts, report) VALUES ('t', 'reported', 1, $1)",
    [JSON.stringify(report)],
  );
  return (await store.approve(1, seen))!;
}
const statuses = async () => (await new IncidentQueries(db).get(1))!.actions.map((a) => a.status);
const passes = (changed = true) => vi.fn(async () => ({ changed, detail: "done" }));

describe("an approved action", () => {
  it("is carried out once, however often it is asked for", async () => {
    const { id } = await approved();
    const apply = passes();
    await runAction({ store, control: { apply } }, id);
    await runAction({ store, control: { apply } }, id);
    expect(apply).toHaveBeenCalledExactlyOnceWith("rollback", "orders");
    expect(await statuses()).toEqual(["succeeded"]);
    expect(await store.approve(1, seen)).toBeNull();
  });

  it("is not carried out once the problem it was for is gone", async () => {
    const { id } = await approved();
    await db.query("UPDATE incident SET status = 'resolved'");
    const apply = passes();
    await runAction({ store, control: { apply } }, id);
    expect(apply).not.toHaveBeenCalled();
    expect(await statuses()).toEqual(["expired"]);
  });

  it("is not carried out after the approval has run out", async () => {
    const { id } = await approved();
    await db.query("UPDATE action SET expires_at = now()");
    const apply = passes();
    await runAction({ store, control: { apply } }, id);
    expect(await store.sweep()).toEqual([]);
    expect(apply).not.toHaveBeenCalled();
    expect(await statuses()).toEqual(["expired"]);
    expect(await store.approve(1, seen)).not.toBeNull();
  });

  it("records a failure, and can then be approved again", async () => {
    const { id } = await approved();
    await runAction({ store, control: { apply: passes(false) } }, id);
    const second = (await store.approve(1, seen))!;
    const apply = vi.fn(async () => {
      throw new Error("unreachable");
    });
    await runAction({ store, control: { apply } }, second.id);
    expect(await statuses()).toEqual(["failed", "failed"]);
  });

  it("waits to be picked up, and is given up if its runner vanishes", async () => {
    const { id } = await approved();
    expect(await store.sweep()).toEqual([id]);
    await store.claim(id);
    expect(await store.sweep()).toEqual([]);
    await db.query("UPDATE action SET started_at = now() - interval '1 hour'");
    await store.sweep();
    expect(await statuses()).toEqual(["failed"]);
  });
});

describe("what can be proposed", () => {
  it("is drawn from the actions the shop understands", () => {
    expect(REMEDIES).toEqual(SHOP_REMEDIES);
  });

  it("is nothing unless the problem is still there and the action is one of ours", () => {
    const incident = {
      source: "demo" as const,
      status: "reported",
      attempts: 1,
      report: report as never,
    };
    expect(proposalFor(incident, [])).toEqual(seen);
    expect(proposalFor({ ...incident, status: "resolved" }, [])).toBeNull();
    // A connected application may have a service of the same name as one in the shop.
    expect(proposalFor({ ...incident, source: "app" }, [])).toBeNull();
    for (const other of [{ action: "scale" }, { action: "investigate" }, { service: "none" }]) {
      expect(proposalFor({ ...incident, report: { ...report, ...other } as never }, [])).toBeNull();
    }
    expect(proposalFor(incident, [{ attempt: 1, status: "running" }])).toBeNull();
    expect(proposalFor(incident, [{ attempt: 1, status: "failed" }])).toEqual(seen);
  });
});

describe("the shop control", () => {
  const requests: string[] = [];
  let healthy = 0;
  const shop = createServer((request, response) => {
    requests.push(`${request.method} ${request.url} ${request.headers.authorization}`);
    if (request.url === "/health") response.statusCode = ++healthy > 1 ? 200 : 503;
    response.setHeader("content-type", "application/json");
    response.end(JSON.stringify({ changed: true, detail: "restarted" }));
  });
  beforeAll(() => new Promise<void>((resolve) => shop.listen(0, "127.0.0.1", resolve)));
  afterAll(() => void shop.close());

  it("sends the token, and waits for a restarted service to answer again", async () => {
    const url = `http://127.0.0.1:${(shop.address() as AddressInfo).port}`;
    const control = new HttpShopControl({
      urls: { gateway: url, orders: url, inventory: url },
      token: "secret",
      pollMs: 5,
    });
    expect(await control.apply("restart", "inventory")).toMatchObject({ changed: true });
    expect(requests[0]).toBe("POST /admin/actions/restart Bearer secret");
    expect(requests.filter((r) => r.includes("/health"))).toHaveLength(2);
  });
});

describe("sessions", () => {
  it("signs in with the password and expires", () => {
    let now = 0;
    const sessions = new Sessions("a-long-test-password", () => now);
    const { token } = sessions.signIn("a-long-test-password", "me");
    expect(sessions.verify(token)).toBe(true);
    expect(sessions.verify(`1${token}`)).toBe(false);
    expect(new Sessions("a-long-test-password").verify(token)).toBe(false);
    now = 13 * 60 * 60 * 1000;
    expect(sessions.verify(token)).toBe(false);
  });

  it("slows down a guesser without locking anyone else out", () => {
    let now = 0;
    const sessions = new Sessions("a-long-test-password", () => now);
    const attempt = (password: string, client: string) => {
      try {
        sessions.signIn(password, client);
        return "in";
      } catch (error) {
        return (error as SignInRefused).reason;
      }
    };
    for (let i = 0; i < 5; i++) expect(attempt("guess", "stranger")).toBe("wrong");
    expect(attempt("a-long-test-password", "stranger")).toBe("throttled");
    expect(attempt("a-long-test-password", "operator")).toBe("in");
    now = 61_000;
    expect(attempt("a-long-test-password", "stranger")).toBe("in");
  });

  it("is off without a password, and refuses a short one", () => {
    const off = new Sessions(undefined);
    expect(off.enabled).toBe(false);
    expect(() => off.signIn("", "me")).toThrow("switched off");
    expect(() => new Sessions("short")).toThrow("at least");
  });
});
