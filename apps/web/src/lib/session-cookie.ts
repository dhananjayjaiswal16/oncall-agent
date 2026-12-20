import { cookies } from "next/headers";
import { cache } from "react";
import { readOperator } from "./api";

export const SESSION_COOKIE = "operator";

export const sessionToken = async () => (await cookies()).get(SESSION_COOKIE)?.value;

/** Asked once per request, by the layout and the page alike. */
export const currentOperator = cache(async () => readOperator(await sessionToken()));
