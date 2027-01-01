import type { Loki } from "../clients/loki.js";
import { MAX_LINES, type LogSource } from "./log-source.js";

/** Label that tells services apart, most specific first. */
const SERVICE_LABELS = ["service_name", "service", "app", "container", "compose_service", "job"];
const LOOK_BACK_MINUTES = 60 * 24;

export async function serviceLabel(loki: Loki): Promise<{ label: string; values: string[] }> {
  const labels = await loki.labels(LOOK_BACK_MINUTES);
  for (const label of SERVICE_LABELS) {
    if (!labels.includes(label)) continue;
    const values = await loki.labelValues(label, LOOK_BACK_MINUTES);
    if (values.length) return { label, values };
  }
  return { label: "job", values: [] };
}

export function lokiLogs(loki: Loki): LogSource {
  let found: ReturnType<typeof serviceLabel> | undefined;
  const discover = () => (found ??= serviceLabel(loki));
  return {
    names: async () => (await discover()).values,
    read: async (name, { minutes, contains }) => {
      const { label } = await discover();
      let query = `{${label}=${JSON.stringify(name)}}`;
      if (contains) query += ` |= ${JSON.stringify(contains)}`;
      // Loki gives the newest first.
      return (await loki.query(query, minutes, MAX_LINES)).reverse();
    },
  };
}
