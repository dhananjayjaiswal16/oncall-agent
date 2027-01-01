import type {
  ConnectDetails,
  ConnectSummary,
  DemoState,
  IncidentSummary,
  IncidentView,
} from "@oncall/server/contract";

/** Read when used, not when built, so that one build runs anywhere. */
export const apiUrl = () => process.env.API_URL ?? "http://127.0.0.1:4105";

const ID = /^[1-9]\d{0,8}$/;

/** The requests a browser may pass on to the API, by method. All else is unreachable from outside. */
const FORWARDED = {
  GET: ["events"],
  POST: ["actions", "rating"],
};

/**
 * The live views, and what a signed-in operator may do. The alert webhook above all stays out of
 * reach.
 */
export function apiPath(method: keyof typeof FORWARDED, segments: string[]): string | null {
  if (method === "GET" && segments.length === 1 && segments[0] === "events") {
    return "/incidents/events";
  }
  const [id, last] = segments;
  if (segments.length !== 2 || !ID.test(id!) || !FORWARDED[method].includes(last!)) return null;
  return `/incidents/${id}/${last}`;
}

/** What the connect page may send. The webhooks stay out of reach. */
export function connectPath(method: "POST" | "PUT" | "DELETE", segments: string[]): string | null {
  const [first = "", second = ""] = segments;
  const allowed =
    (method === "PUT" && segments.length === 1 && first === "settings") ||
    (method === "POST" &&
      segments.length === 1 &&
      ["password", "uploads", "test", "investigations"].includes(first)) ||
    (method === "DELETE" &&
      segments.length === 2 &&
      first === "uploads" &&
      /^[\w .()-]{1,100}$/.test(second) &&
      second !== "." &&
      second !== "..");
  return allowed ? `/connect/${segments.map(encodeURIComponent).join("/")}` : null;
}

/** null when the API cannot be reached: the live view will fill the page in when it can. */
async function read<T>(
  path: string,
  init?: RequestInit,
): Promise<{ status: number; body: T } | null> {
  try {
    const response = await fetch(`${apiUrl()}${path}`, {
      ...init,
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

/** null when this server does not let an application be connected. */
export async function readConnect(): Promise<ConnectSummary | null> {
  return (await read<ConnectSummary | null>("/connect"))?.body ?? null;
}

export async function readConnectDetails(
  token: string | undefined,
): Promise<ConnectDetails | null> {
  const found = await read<ConnectDetails | null>("/connect/details", {
    headers: authorization(token),
  });
  return found?.body ?? null;
}

export async function readDemo(): Promise<DemoState | null> {
  return (await read<DemoState | null>("/demo"))?.body ?? null;
}

export async function readIncident(id: string): Promise<IncidentView | "missing" | null> {
  if (!ID.test(id)) return "missing";
  const found = await read<IncidentView | null>(`/incidents/${id}`);
  return found?.status === 404 ? "missing" : (found?.body ?? null);
}

export interface Operator {
  /** False when the server has no password set, and so nothing can be approved. */
  enabled: boolean;
  signedIn: boolean;
  /** The API could not be asked, so neither of the above means anything yet. */
  unknown?: boolean;
}

export const authorization = (token: string | undefined): Record<string, string> =>
  token ? { Authorization: `Bearer ${token}` } : {};

export async function readOperator(token: string | undefined): Promise<Operator> {
  const found = await read<Operator | null>("/session", { headers: authorization(token) });
  return found?.body ?? { enabled: false, signedIn: false, unknown: true };
}
