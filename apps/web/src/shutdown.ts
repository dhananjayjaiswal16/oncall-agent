/**
 * Next.js waits for open requests before it exits, and a live view never ends by itself. The
 * Docker image turns off its handlers (NEXT_MANUAL_SIG_HANDLE) so that these apply.
 */
if (process.env.NEXT_MANUAL_SIG_HANDLE) {
  for (const signal of ["SIGTERM", "SIGINT"] as const) process.once(signal, () => process.exit(0));
}

export {};
