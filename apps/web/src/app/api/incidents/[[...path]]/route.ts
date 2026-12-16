import { apiUrl, eventsPath } from "../../../../lib/api";

export const dynamic = "force-dynamic";

export async function GET(request: Request, context: { params: Promise<{ path?: string[] }> }) {
  const path = eventsPath((await context.params).path ?? []);
  if (!path) return new Response(null, { status: 404 });

  try {
    // Passing the signal on closes the upstream stream when the viewer leaves.
    const upstream = await fetch(`${apiUrl()}${path}`, {
      cache: "no-store",
      signal: request.signal,
    });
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
