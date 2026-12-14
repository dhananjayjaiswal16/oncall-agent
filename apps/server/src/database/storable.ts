/**
 * Postgres refuses the zero character and half of a surrogate pair. Both can arrive in alerts,
 * logs or model replies, and must not fail a write.
 */
export function storable<T>(value: T): T {
  if (typeof value === "string") return value.replaceAll("\u0000", "").toWellFormed() as T;
  if (Array.isArray(value)) return value.map(storable) as T;
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, item]) => [storable(key), storable(item)]),
  ) as T;
}
