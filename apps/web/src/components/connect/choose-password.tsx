"use client";

import { useRouter } from "next/navigation";
import type { FormEvent } from "react";
import { useSend } from "../../lib/send";

export function ChoosePassword() {
  const router = useRouter();
  const { send, sending, problem } = useSend();

  async function choose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const password = new FormData(event.currentTarget).get("password");
    if (await send("/api/connect/password", "POST", { password })) router.refresh();
  }

  return (
    <form className="panel" onSubmit={(event) => void choose(event)}>
      <h2>Choose a password</h2>
      <p>It protects your settings and your API key. At least 12 characters.</p>
      <label htmlFor="password">Password</label>
      <input
        id="password"
        name="password"
        type="password"
        autoComplete="new-password"
        minLength={12}
        required
      />
      <button className="primary" disabled={sending}>
        Continue
      </button>
      <p className="failed" role="alert">
        {problem}
      </p>
    </form>
  );
}
