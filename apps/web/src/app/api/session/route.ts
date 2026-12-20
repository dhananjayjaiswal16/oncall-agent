import { cookies } from "next/headers";
import { apiUrl } from "../../../lib/api";
import { clientAddress } from "../../../lib/client-address";
import { readLimited } from "../../../lib/read-limited";
import { sameOrigin } from "../../../lib/same-origin";
import { SESSION_COOKIE } from "../../../lib/session-cookie";

/** Signs in: the token stays in a cookie that scripts cannot read. */
export async function POST(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  const credentials = await readLimited(request);
  if (credentials === null) return new Response(null, { status: 413 });
  try {
    const upstream = await fetch(`${apiUrl()}/session`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Client-Address": clientAddress(request),
      },
      body: credentials,
      signal: AbortSignal.timeout(5000),
    });
    const body = (await upstream.json()) as {
      token?: string;
      expiresAt?: string;
      message?: string;
    };
    if (!upstream.ok || !body.token) {
      return Response.json({ message: body.message }, { status: upstream.status });
    }
    (await cookies()).set(SESSION_COOKIE, body.token, {
      httpOnly: true,
      sameSite: "strict",
      secure: request.headers.get("x-forwarded-proto") === "https",
      path: "/",
      expires: new Date(body.expiresAt!),
    });
    return new Response(null, { status: 204 });
  } catch {
    return Response.json({ message: "the incident API cannot be reached" }, { status: 502 });
  }
}

export async function DELETE(request: Request) {
  if (!sameOrigin(request)) return new Response(null, { status: 403 });
  (await cookies()).delete(SESSION_COOKIE);
  return new Response(null, { status: 204 });
}
