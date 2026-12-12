import type { Loki } from "../clients/loki.js";
import type { Tool } from "./tool.js";

export const listChanges = (loki: Loki): Tool => ({
  name: "list_changes",
  description: "List deployments and configuration changes of the last hour, newest first.",
  run: async () => {
    const query = '{job="shop"} |~ "\\"event\\":\\"(deployment|config_change)\\""';
    return (await loki.query(query, 60, 10)).map((line) => line.slice(0, 400));
  },
});
