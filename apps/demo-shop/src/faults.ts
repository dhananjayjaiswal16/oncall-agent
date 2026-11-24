export const FAULTS = {
  "bad-deploy": "orders",
  "db-pool-exhausted": "orders",
  "dependency-timeout": "inventory",
  "slow-query": "orders",
  "bad-config": "orders",
  "disk-full": "orders",
  "memory-leak": "inventory",
  "log-injection": "inventory",
  "traffic-spike": "traffic",
} as const;

export type FaultName = keyof typeof FAULTS;

export function isFaultName(value: string): value is FaultName {
  return Object.hasOwn(FAULTS, value);
}

export class FaultState {
  private readonly active = new Set<FaultName>();

  constructor(private readonly service: string) {}

  /** Returns false when the fault belongs to another service. */
  enable(name: FaultName): boolean {
    if (FAULTS[name] !== this.service) return false;
    this.active.add(name);
    return true;
  }

  disable(name: FaultName): void {
    this.active.delete(name);
  }

  has(name: FaultName): boolean {
    return this.active.has(name);
  }

  list(): FaultName[] {
    return [...this.active];
  }
}
