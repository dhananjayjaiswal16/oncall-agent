"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useSend } from "../../lib/send";

export function SignInForm({ next }: { next: string }) {
  const router = useRouter();
  const { send, sending, problem } = useSend();

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    if (await send("/api/session", "POST", { password })) {
      router.push(next);
      router.refresh();
    }
  }

  return (
    <form className="panel" onSubmit={(event) => void signIn(event)}>
      <label htmlFor="password">Operator password</label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
      />
      <button className="primary" disabled={sending}>
        Sign in
      </button>
      <p className="failed" role="alert">
        {problem}
      </p>
    </form>
  );
}
