export async function register() {
  // A separate file, so that the edge build never sees Node's process functions.
  if (process.env.NEXT_RUNTIME === "nodejs") await import("./shutdown");
}
