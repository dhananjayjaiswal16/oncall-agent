/** Reading logs of any application: JSON lines or plain text. */
export interface Entry {
  /** What repeats of the same message have in common. */
  key: string;
  line: string;
  isProblem: boolean;
}

/** Terminal colours. */
const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const PROBLEM_WORDS =
  /\b(warn|warning|error|err|fatal|critical|crit|panic|fail|failed|failure|refused|denied|unhandled|timeout|timed out)\b|exception|traceback/i;
const PROBLEM_LEVELS = /^(warn|warning|error|err|fatal|critical|crit|alert|emerg|panic)$/i;
/** Lines that belong to the one before them, as in a stack trace. */
const CONTINUATION = /^(\s+|at |Caused by:|Traceback |\.\.\. \d+ more)/;
const MAX_ENTRY_CHARS = 600;

export function joinContinuations(lines: string[]): string[] {
  const joined: string[] = [];
  for (const raw of lines) {
    const line = raw.replace(ANSI, "").replace(/\r$/, "");
    if (!line.trim()) continue;
    const last = joined.length - 1;
    if (last >= 0 && CONTINUATION.test(line)) {
      if (joined[last]!.length < MAX_ENTRY_CHARS) joined[last] += ` ⏎ ${line.trim()}`;
    } else joined.push(line);
  }
  return joined;
}

/** Times, ids and numbers differ between repeats of one message. */
const variable = (text: string) =>
  text
    .replace(/\d{4}-\d\d-\d\d[T ]\d\d:\d\d(:\d\d)?([.,]\d+)?(Z|[+-]\d\d:?\d\d)?/g, "<time>")
    .replace(/\b[0-9a-f]{8}-[0-9a-f-]{27}\b/gi, "<id>")
    .replace(/\b(0x)?[0-9a-f]*\d[0-9a-f]*\b/gi, "<n>");

export function toEntry(line: string): Entry {
  let message = line;
  let level: unknown;
  if (line.trimStart().startsWith("{")) {
    try {
      const json = JSON.parse(line) as Record<string, unknown>;
      level = json.level ?? json.severity ?? json["log.level"] ?? json.lvl;
      const text = json.msg ?? json.message ?? json.error ?? json.event;
      if (typeof text === "string" && text) message = text;
    } catch {
      // Not JSON after all.
    }
  }
  const isProblem =
    typeof level === "number"
      ? level >= 40
      : typeof level === "string"
        ? PROBLEM_LEVELS.test(level)
        : PROBLEM_WORDS.test(line);
  const kind = typeof level === "string" || typeof level === "number" ? level : "";
  return { key: `${kind} ${variable(message)}`, line, isProblem };
}

/** Problems first and, among those, the rarest: unusual lines are the most telling. */
export function groupEntries(entries: Entry[], maxGroups: number) {
  const groups = new Map<string, { count: number; isProblem: boolean; latest: string }>();
  for (const { key, line, isProblem } of entries) {
    const group = groups.get(key);
    const latest = line.slice(0, 300);
    if (group) Object.assign(group, { count: group.count + 1, latest });
    else groups.set(key, { count: 1, isProblem, latest });
  }
  return [...groups.values()]
    .sort((a, b) => Number(b.isProblem) - Number(a.isProblem) || a.count - b.count)
    .slice(0, maxGroups)
    .map(({ count, latest }) => ({ count, latest }));
}
