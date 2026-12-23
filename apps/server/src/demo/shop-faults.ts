import type { DemoFault } from "./faults.js";

export interface ShopFaults {
  set(fault: DemoFault, on: boolean): Promise<void>;
}

export class HttpShopFaults implements ShopFaults {
  constructor(private readonly urls: Record<DemoFault["service"], string>) {}

  async set({ name, service }: DemoFault, on: boolean): Promise<void> {
    const response = await fetch(`${this.urls[service]}/admin/faults/${name}`, {
      method: on ? "POST" : "DELETE",
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) throw new Error(`${service} answered ${response.status}`);
  }
}
