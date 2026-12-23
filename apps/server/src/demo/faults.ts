/** The faults a visitor may switch on: each alerts quickly and does no lasting harm. */
export const DEMO_FAULTS = [
  {
    name: "bad-deploy",
    service: "orders",
    title: "Ship a bad release",
    summary: "A new discount breaks some checkouts.",
  },
  {
    name: "bad-config",
    service: "orders",
    title: "Push a wrong setting",
    summary: "Orders looks for inventory at the wrong address.",
  },
  {
    name: "db-pool-exhausted",
    service: "orders",
    title: "Hog the database",
    summary: "A report job keeps every database connection.",
  },
  {
    name: "dependency-timeout",
    service: "inventory",
    title: "Slow a supplier",
    summary: "Inventory waits on a warehouse that answers too late.",
  },
] as const;

export type DemoFault = (typeof DEMO_FAULTS)[number];
