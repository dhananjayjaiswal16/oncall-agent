const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Whether the request asks for this computer by name. A website can point a name of its own at
 * 127.0.0.1, and would then pass the same-origin check.
 */
export function localHost(request: Request): boolean {
  try {
    return LOCAL.has(new URL(`http://${request.headers.get("host")}`).hostname);
  } catch {
    return false;
  }
}
