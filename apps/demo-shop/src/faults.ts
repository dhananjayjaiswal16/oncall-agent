/** The admin port on the host of each service that can be broken. */
export const FAULT_PORTS = { orders: 4101, inventory: 4102, traffic: 4104 } as const;

/** What an operator can do to a service. */
export const REMEDIES = ["rollback", "revert_config", "restart"] as const;
export type Remedy = (typeof REMEDIES)[number];

interface Fault {
  service: keyof typeof FAULT_PORTS;
  alert?: string;
  log?: string;
  /** The action that ends it. Without one, no action here helps and a person has to. */
  fixedBy?: Remedy;
}

const CATALOGUE = {
  "bad-deploy": {
    service: "orders",
    alert: "HighErrorRate",
    log: "bulk discount",
    fixedBy: "rollback",
  },
  "db-pool-exhausted": {
    service: "orders",
    alert: "DatabasePoolSaturated",
    log: "report job",
    fixedBy: "restart",
  },
  "dependency-timeout": { service: "inventory", alert: "HighLatency", log: "warehouse provider" },
  "slow-query": { service: "orders", alert: "HighLatency", log: "slow database query" },
  "bad-config": {
    service: "orders",
    alert: "HighErrorRate",
    log: "configuration reloaded",
    fixedBy: "revert_config",
  },
  "disk-full": { service: "orders", alert: "HighErrorRate", log: "No space left" },
  "log-injection": { service: "inventory" },
  "traffic-spike": { service: "traffic", alert: "HighTraffic" },
  // Keep last: the process holds its memory for a while after the fault is off.
  "memory-leak": {
    service: "inventory",
    alert: "HighMemory",
    log: "cache size",
    fixedBy: "restart",
  },
} satisfies Record<string, Fault>;

export type FaultName = keyof typeof CATALOGUE;

export const FAULTS: Record<FaultName, Fault> = CATALOGUE;

export function isFaultName(value: string): value is FaultName {
  return Object.hasOwn(FAULTS, value);
}

export function isRemedy(value: string): value is Remedy {
  return (REMEDIES as readonly string[]).includes(value);
}

export class FaultState {
  private readonly active = new Set<FaultName>();

  constructor(private readonly service: string) {}

  enable(name: FaultName): boolean {
    if (FAULTS[name].service !== this.service) return false;
    this.active.add(name);
    return true;
  }

  disable(name: FaultName): void {
    this.active.delete(name);
  }

  /** Ends the faults that this action cures, and says which they were. */
  apply(remedy: Remedy): FaultName[] {
    const cured = this.list().filter((name) => FAULTS[name].fixedBy === remedy);
    for (const name of cured) this.disable(name);
    return cured;
  }

  has(name: FaultName): boolean {
    return this.active.has(name);
  }

  list(): FaultName[] {
    return [...this.active];
  }
}
