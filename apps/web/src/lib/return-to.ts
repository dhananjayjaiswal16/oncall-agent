/** Where to go after signing in: an incident of this app, never an address from elsewhere. */
export const returnTo = (next: unknown) =>
  typeof next === "string" && /^\/(incidents\/\d{1,9}|connect)$/.test(next) ? next : "/";
