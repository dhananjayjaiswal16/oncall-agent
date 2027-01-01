import { cookies } from "next/headers";
import { apiUrl, authorization, connectPath } from "../../../../lib/api";
import { clientAddress } from "../../../../lib/client-address";
import { localHost } from "../../../../lib/local-host";
import { readLimited } from "../../../../lib/read-limited";
import { sameOrigin } from "../../../../lib/same-origin";
import { SESSION_COOKIE, sessionToken } from "../../../../lib/session-cookie";

export const dynamic = "force-dynamic";

/** An uploaded log, written as JSON. */
const MAX_BODY_BYTES = 6_000_000;

type Context = { params: Promise<{ path: string[] }> };

async function forward(request: Request, context: Context, method: "POST" | "PUT" | "DELETE") {
  const { path: segments } = await context.params;
  const path = connectPath(method, segments);
  if (!path) return new Response(null, { status: 404 });
  if (!sameOrigin(request) || !localHost(request)) return new Response(null, { status: 403 });
  const body = await readLimited(request, MAX_BODY_BYTES);
  if (body === null) return new Response(null, { status: 413 });
  try {
    const upstream = await fetch(`${apiUrl()}${path}`, {
      method,
      headers: {
        ...(body ? { "Content-Type": "application/json" } : {}),
        "X-Client-Address": clientAddress(request),
        ...authorization(await sessionToken()),
      },
      ...(body ? { body } : {}),
      cache: "no-store",
      signal: AbortSignal.timeout(30_000),
    });
    if (path === "/connect/password" && upstream.ok) return signedIn(request, upstream);
    return new Response(upstream.status === 204 ? null : await upstream.text(), {
      status: upstream.status,
      headers: { "Content-Type": upstream.headers.get("content-type") ?? "text/plain" },
    });
  } catch {
    return Response.json({ message: "the incident API cannot be reached" }, { status: 502 });
  }
}

/** Choosing the password signs in: the token stays in a cookie that scripts cannot read. */
async function signedIn(request: Request, upstream: Response) {
  const { token, expiresAt } = (await upstream.json()) as { token: string; expiresAt: string };
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "strict",
    secure: request.headers.get("x-forwarded-proto") === "https",
    path: "/",
    expires: new Date(expiresAt),
  });
  return new Response(null, { status: 204 });
}

export const POST = (request: Request, context: Context) => forward(request, context, "POST");
export const PUT = (request: Request, context: Context) => forward(request, context, "PUT");
export const DELETE = (request: Request, context: Context) => forward(request, context, "DELETE");
