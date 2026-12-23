import type { DemoStore } from "./demo-store.js";
import { DEMO_FAULTS, type DemoFault } from "./faults.js";
import type { ShopFaults } from "./shop-faults.js";

export class DemoService {
  constructor(
    private readonly store: DemoStore,
    private readonly shop: ShopFaults,
  ) {}

  async state() {
    const active = await this.store.active();
    return {
      enabled: true as const,
      faults: DEMO_FAULTS.map(({ name, title, summary }) => ({ name, title, summary })),
      active: active && { fault: active.fault, until: active.clearsAt },
      availableAt: await this.store.availableAt(),
    };
  }

  /** "wait" if another turn is not allowed yet. */
  async start(fault: DemoFault): Promise<"started" | "wait"> {
    const run = await this.store.start(fault.name);
    if (!run) return "wait";
    try {
      await this.shop.set(fault, true);
    } catch (error) {
      await this.store.cancel(run.id);
      throw error;
    }
    return "started";
  }

  /** Switches off what has had its time. One that cannot be reached is tried again next time. */
  async clearDue(): Promise<void> {
    for (const run of await this.store.due()) {
      const fault = DEMO_FAULTS.find(({ name }) => name === run.fault);
      if (fault) await this.shop.set(fault, false);
      await this.store.cleared(run.id);
    }
  }
}
