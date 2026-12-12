import type { Series } from "../clients/prometheus.js";

/** Shrinks a metrics result until it fits, keeping the newest points and saying what was left out. */
export function fitSeries(result: Series[], maxChars: number) {
  let series = Math.min(result.length, 12);
  let points = 20;
  for (;;) {
    const shown = result.slice(0, series).map(({ metric, values }) => ({
      metric,
      values: values.slice(-points).map(([time, value]) => {
        const n = Number(value);
        return [
          new Date(time * 1000).toISOString().slice(11, 19),
          Number.isFinite(n) ? Number(n.toFixed(3)) : value,
        ];
      }),
    }));
    const omittedSeries = result.length - series;
    const fitted = {
      ...(omittedSeries
        ? { omittedSeries, hint: "aggregate with sum by (...) to see all of them" }
        : {}),
      series: shown,
    };
    if (JSON.stringify(fitted).length <= maxChars || (series === 1 && points <= 2)) return fitted;
    if (points > 5) points = Math.ceil(points / 2);
    else if (series > 1) series--;
    else points--;
  }
}

function groupKey(line: string): string {
  try {
    const { level, msg } = JSON.parse(line) as { level?: unknown; msg?: unknown };
    return typeof msg === "string" && msg ? `${String(level)} ${msg}` : line;
  } catch {
    return line; // not JSON
  }
}

/** Groups repeats of a message, so that a few rare lines are not buried under thousands of errors. */
export function groupLogs(lines: string[], maxGroups: number) {
  const groups = new Map<string, { count: number; latest: string }>();
  for (const line of lines) {
    const key = groupKey(line);
    const group = groups.get(key);
    if (group) group.count++;
    else groups.set(key, { count: 1, latest: line.slice(0, 400) });
  }
  // Rarest first: unusual lines are the most telling and must survive truncation.
  return [...groups.values()].sort((a, b) => a.count - b.count).slice(0, maxGroups);
}
