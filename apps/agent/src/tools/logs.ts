import type { Loki } from "../clients/loki.js";
import { SHOP_SERVICES } from "../services.js";
import { groupLogs } from "./format.js";
import { clamp, type Tool } from "./tool.js";

export const searchLogs = (loki: Loki): Tool => ({
  name: "search_logs",
  description:
    "Read recent logs of one service, grouped by message with a count and the latest line, " +
    "rarest first.",
  parameters: {
    type: "object",
    properties: {
      service: { type: "string", enum: SHOP_SERVICES },
      contains: { type: "string", description: "Only lines containing this text" },
      errorsAndWarningsOnly: { type: "boolean" },
      minutes: { type: "integer", description: "Default 10, max 60" },
      limit: { type: "integer", description: "Message groups to return, default 20, max 50" },
    },
    required: ["service"],
  },
  run: async ({ service, contains, errorsAndWarningsOnly, minutes, limit }) => {
    // Only a known name goes into the query, so that it cannot be rewritten.
    const known = SHOP_SERVICES.find((name) => name === service);
    if (!known) throw new Error("unknown service");
    let logql = `{job="shop", service="${known}"}`;
    if (errorsAndWarningsOnly) logql += ' |~ "\\"level\\":(40|50|60)"';
    if (typeof contains === "string" && contains) logql += ` |= ${JSON.stringify(contains)}`;
    const lines = await loki.query(logql, clamp(minutes, 10, 60), 2000);
    return groupLogs(lines, clamp(limit, 20, 50));
  },
});
