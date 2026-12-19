export interface Authorised {
  headers: { authorization?: string };
}

export const bearerToken = ({ headers }: Authorised) =>
  /^Bearer (.+)$/.exec(headers.authorization ?? "")?.[1] ?? "";
