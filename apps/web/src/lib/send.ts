"use client";

import { useState } from "react";

/** The session has ended: load the page again, which then offers signing in. */
export const reloadPage = () => window.location.reload();

/** Sends something that changes state, and keeps what to tell the user if it is refused. */
export function useSend(onSignedOut?: () => void) {
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState("");

  /** The response if it was accepted, otherwise null. */
  async function send(
    url: string,
    method: "POST" | "PUT" | "DELETE",
    body?: object,
  ): Promise<Response | null> {
    setSending(true);
    setProblem("");
    try {
      const response = await fetch(url, {
        method,
        headers: { "Content-Type": "application/json" },
        ...(body ? { body: JSON.stringify(body) } : {}),
      });
      if (response.status === 401) onSignedOut?.();
      if (!response.ok) setProblem(await explain(response));
      return response.ok ? response : null;
    } catch {
      setProblem("The server cannot be reached. Try again.");
      return null;
    } finally {
      setSending(false);
    }
  }

  return { send, sending, problem };
}

async function explain(response: Response): Promise<string> {
  const { message } = (await response.json().catch(() => ({}))) as { message?: string };
  const text = message ?? `the server answered ${response.status}`;
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
