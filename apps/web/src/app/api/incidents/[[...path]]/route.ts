import { apiPath, apiUrl, authorization } from "../../../../lib/api";
import { clientAddress } from "../../../../lib/client-address";
import { readLimited } from "../../../../lib/read-limited";
import { sameOrigin } from "../../../../lib/same-origin";
import { sessionToken } from "../../../../lib/session-cookie";
import { viewerLimit } from "../../../../lib/viewer-limit";

export const dynamic = "force-dynamic";

const takeViewer = viewerLimit({ total: 200, perClient: 12 });

type Context = { params: Promise<{ path?: string[] }> };

const segments = async (context: Context) => (await context.params).path ?? [];

async function forward(path: string, init: RequestInit) {
  try {
    const upstream = await fetch(`${apiUrl()}${path}`, { ...init, cache: "no-store" });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: {
        "Content-Type": upstream.headers.get("content-type") ?? "text/plain",
        // "no-transform" stops compression, which would hold events back.
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
      },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}

export async function GET(request: Request, context: Context) {
  const path = apiPath("GET", await segments(context));
  if (!path) return new Response(null, { status: 404 });
  const leave = takeViewer(clientAddress(request));
  if (!leave) return new Response(null, { status: 429 });
  // Passing the signal on closes the upstream stream when the viewer leaves.
  return until(await forward(path, { signal: request.signal }), request.signal, leave);
}

/** Calls `done` once the response has been sent in full, or the viewer has left. */
function until(response: Response, signal: AbortSignal, done: () => void): Response {
  if (!response.body) {
    done();
    return response;
  }
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  void response.body
    .pipeTo(writable, { signal })
    .catch(() => undefined)
    .finally(done);
  return new Response(readable, response);
}

export async function POST(request: Request, context: Context) {
  const path = apiPath("POST", await segments(context));
  if (!path) return new Response(null, { status: 404 });
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const body = await readLimited(request);
  if (body === null) return new Response(null, { status: 413 });
  return forward(path, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...authorization(await sessionToken()) },
    body,
    signal: AbortSignal.timeout(10_000),
  });
}
