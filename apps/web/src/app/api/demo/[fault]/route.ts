import { apiUrl } from "../../../../lib/api";
import { sameOrigin } from "../../../../lib/same-origin";

const NAME = /^[a-z-]{1,40}$/;

/** Switches on a prepared fault. Anyone may ask; the API decides how often. */
export async function POST(request: Request, context: { params: Promise<{ fault: string }> }) {
  const { fault } = await context.params;
  if (!NAME.test(fault)) return new Response(null, { status: 404 });
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  try {
    const upstream = await fetch(`${apiUrl()}/demo/faults/${fault}`, {
      method: "POST",
      signal: AbortSignal.timeout(10_000),
    });
    return new Response(upstream.body, {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("content-type") ?? "text/plain" },
    });
  } catch {
    return new Response(null, { status: 502 });
  }
}
