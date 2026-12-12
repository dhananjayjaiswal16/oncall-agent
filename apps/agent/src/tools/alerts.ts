import type { Prometheus } from "../clients/prometheus.js";
import type { Tool } from "./tool.js";

export const listAlerts = (prometheus: Prometheus): Tool => ({
  name: "list_alerts",
  description: "List the alerts that are firing now.",
  run: () => prometheus.alerts(),
});
