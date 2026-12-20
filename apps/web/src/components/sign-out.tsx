"use client";

import { useRouter } from "next/navigation";
import { useSend } from "../lib/send";

export function SignOut() {
  const router = useRouter();
  const { send, sending } = useSend();

  async function signOut() {
    if (await send("/api/session", "DELETE")) router.refresh();
  }

  return (
    <button disabled={sending} onClick={() => void signOut()}>
      Sign out
    </button>
  );
}
