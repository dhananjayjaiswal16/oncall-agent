import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { createService } from "../src/base.js";

const directory = mkdtempSync(join(tmpdir(), "shop-"));
afterAll(() => rmSync(directory, { recursive: true, force: true }));

const act = (
  { app }: ReturnType<typeof createService>,
  remedy: string,
  authorization = "Bearer secret",
) => app.inject({ method: "POST", url: `/admin/actions/${remedy}`, headers: { authorization } });

const orders = (extra: Partial<Parameters<typeof createService>[0]> = {}) =>
  createService({ service: "orders", actionToken: "secret", ...extra });

describe("operator actions", () => {
  it("refuses anyone without the token, and everyone when there is none", async () => {
    const service = orders();
    service.faults.enable("bad-deploy");
    expect((await act(service, "rollback", "Bearer guess")).statusCode).toBe(401);
    expect((await act(service, "rollback", "")).statusCode).toBe(401);
    const open = createService({ service: "orders" });
    expect((await act(open, "rollback", "Bearer ")).statusCode).toBe(401);
    expect(service.faults.list()).toEqual(["bad-deploy"]);
  });

  it("ends only what the action cures", async () => {
    const service = orders();
    const cured = vi.fn();
    service.whenCured("bad-deploy", cured);
    service.faults.enable("bad-deploy");
    service.faults.enable("disk-full");

    expect((await act(service, "revert_config")).json()).toMatchObject({ changed: false });
    expect((await act(service, "rollback")).json()).toMatchObject({ changed: true });
    expect(service.faults.list()).toEqual(["disk-full"]);
    expect(cured).toHaveBeenCalledOnce();
    expect((await act(service, "delete")).statusCode).toBe(404);
  });

  it("keeps what a restart cannot cure through the restart", async () => {
    const logFile = join(directory, "orders.log");
    const exit = vi.fn();
    const before = orders({ logFile, exit });
    before.faults.enable("bad-deploy");
    before.faults.enable("db-pool-exhausted");

    await act(before, "restart");
    await vi.waitFor(() => expect(exit).toHaveBeenCalledOnce());

    expect(orders({ logFile }).faults.list()).toEqual(["bad-deploy"]);
    // Read once: a later start is a clean one.
    expect(orders({ logFile }).faults.list()).toEqual([]);
  });
});
