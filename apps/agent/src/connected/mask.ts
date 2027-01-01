const SECRETS: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, "[key]"],
  [/\beyJ[\w-]{8,}\.[\w-]{8,}\.[\w-]{8,}/g, "[token]"],
  [
    /\b(AIza[\w-]{30,}|sk-[\w-]{20,}|gh[pousr]_\w{30,}|AKIA[0-9A-Z]{16}|xox[abprs]-[\w-]{10,})/g,
    "[key]",
  ],
  [/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, "$1 [token]"],
  [/([a-z][a-z0-9+.-]*:\/\/[^\s/:@"']*):[^\s/@"']+@/gi, "$1:[password]@"],
  // Keeps the name of the field, in plain text and in JSON alike.
  [
    /((?:password|passwd|pwd|secret|token|api[-_]?key|authorization|cookie)["']?\s*[:=]\s*["']?)(?!\[|Bearer|Basic)[^\s"',;&}]+/gi,
    "$1[hidden]",
  ],
  [/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, "[email]"],
];

/** Hides what looks like a secret. A safety net, not a guarantee. */
export function mask(text: string): string {
  return SECRETS.reduce(
    (masked, [pattern, replacement]) => masked.replace(pattern, replacement),
    text,
  );
}
