import type { IncidentSummary, IncidentView } from "@oncall/server/contract";

/** Read when used, not when built, so that one build runs anywhere. */
export const apiUrl = () => process.env.API_URL ?? "http://127.0.0.1:4105";

const ID = /^[1-9]\d{0,8}$/;

/**
 * The only requests a browser may pass on to the API: the two live views. Everything else, the
 * alert webhook above all, stays unreachable from outside.
 */
export function eventsPath(segments: string[]): string | null {
  if (segments.length === 1 && segments[0] === "events") return "/incidents/events";
  const [id, last] = segments;
  if (segments.length === 2 && ID.test(id!) && last === "events") return `/incidents/${id}/events`;
  return null;
}

/** null when the API cannot be reached: the live view will fill the page in when it can. */
async function read<T>(path: string): Promise<{ status: number; body: T } | null> {
  try {
    const response = await fetch(`${apiUrl()}${path}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(3000),
    });
    if (!response.ok) return { status: response.status, body: null as T };
    return { status: response.status, body: (await response.json()) as T };
  } catch {
    return null;
  }
}

export async function readIncidents(): Promise<IncidentSummary[] | null> {
  return (await read<IncidentSummary[] | null>("/incidents"))?.body ?? null;
}

export async function readIncident(id: string): Promise<IncidentView | "missing" | null> {
  if (!ID.test(id)) return "missing";
  const found = await read<IncidentView | null>(`/incidents/${id}`);
  return found?.status === 404 ? "missing" : (found?.body ?? null);
}
