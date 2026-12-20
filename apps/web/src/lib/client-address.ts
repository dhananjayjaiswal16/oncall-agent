/** The last hop is the one added by the proxy in front; earlier entries are the sender's claim. */
export const clientAddress = (request: Request) =>
  request.headers.get("x-forwarded-for")?.split(",").at(-1)?.trim() || "unknown";
