import { describe, expect, it } from "vitest";
import { DemoStore, GAP_MINUTES, RUN_MINUTES, RUNS_PER_DAY } from "../src/demo/demo-store.js";
import { DemoService } from "../src/demo/demo.service.js";
import { DEMO_FAULTS, type DemoFault } from "../src/demo/faults.js";
import { FAULTS } from "../../demo-shop/src/faults.js";
import { JOIN_MINUTES } from "../src/incidents/alert-intake.js";
import { testDatabase } from "./support/database.js";

const db = testDatabase();
const store = new DemoStore(db);
const fault = DEMO_FAULTS[0];

const calls: string[] = [];
let shopDown = false;
const service = new DemoService(store, {
  set: async ({ name }: DemoFault, on: boolean) => {
    if (shopDown) throw new Error("down");
    calls.push(`${name} ${on ? "on" : "off"}`);
  },
});

const later = (minutes: number) =>
  db.query(
    `UPDATE demo_run SET started_at = started_at - make_interval(mins => $1),
       clears_at = clears_at - make_interval(mins => $1)`,
    [minutes],
  );

describe("prepared faults for visitors", () => {
  it("are faults the shop has, on the service named", () => {
    for (const { name, service: target } of DEMO_FAULTS) {
      expect(FAULTS[name].service).toBe(target);
      expect(FAULTS[name].alert).toBeDefined();
    }
  });

  it("leave the last incident time to close to newcomers", () => {
    // The margin is for the alert to clear once the fault is off.
    expect(GAP_MINUTES).toBeGreaterThanOrEqual(RUN_MINUTES + JOIN_MINUTES + 3);
  });

  it("come one at a time, and switch themselves off", async () => {
    calls.length = 0;
    expect(await service.start(fault)).toBe("started");
    expect(await service.start(DEMO_FAULTS[1])).toBe("wait");
    await service.clearDue();
    expect((await service.state()).active?.fault).toBe(fault.name);

    await later(GAP_MINUTES + 1);
    await service.clearDue();
    await service.clearDue();
    expect(calls).toEqual([`${fault.name} on`, `${fault.name} off`]);
    expect(await service.state()).toMatchObject({ active: null, availableAt: null });
  });

  it("are limited for the day", async () => {
    for (let run = 0; run < RUNS_PER_DAY; run++) {
      expect(await service.start(fault)).toBe("started");
      await later(GAP_MINUTES + 1);
    }
    expect(await service.start(fault)).toBe("wait");
    expect((await service.state()).availableAt!.getTime()).toBeGreaterThan(Date.now());
    await later(24 * 60);
    expect(await service.start(fault)).toBe("started");
  });

  it("do not use up a turn when the shop cannot be reached", async () => {
    shopDown = true;
    await expect(service.start(fault)).rejects.toThrow("down");
    shopDown = false;
    expect(await service.start(fault)).toBe("started");
  });
});
