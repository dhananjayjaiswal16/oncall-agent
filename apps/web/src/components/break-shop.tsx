"use client";

import type { DemoState } from "@oncall/server/contract";
import { reloadPage, useSend } from "../lib/send";
import { Time } from "./time";

/** Lets a visitor cause a problem for the agent to investigate. */
export function BreakShop({ demo }: { demo: DemoState | null }) {
  const { send, sending, problem } = useSend();
  if (!demo?.enabled) return null;
  const { faults, active, availableAt } = demo;
  const running = faults.find(({ name }) => name === active?.fault);

  async function start(name: string) {
    if (await send(`/api/demo/${name}`, "POST")) reloadPage();
  }

  return (
    <section className="panel" aria-labelledby="break-shop">
      <h2 id="break-shop">Break the demo shop</h2>
      {running && active ? (
        <p>
          <strong>{running.title}</strong> is switched on until <Time iso={active.until} />. An
          incident appears below within about a minute.
        </p>
      ) : (
        <p>Pick a problem and watch the agent work out what happened.</p>
      )}
      <ul className="faults">
        {faults.map(({ name, title, summary }) => (
          <li key={name}>
            <button disabled={sending || Boolean(availableAt)} onClick={() => void start(name)}>
              {title}
            </button>
            <span>{summary}</span>
          </li>
        ))}
      </ul>
      {availableAt && (
        <p className="note">
          Each investigation uses a free model quota, so the next one can start after{" "}
          <Time iso={availableAt} />.
        </p>
      )}
      <p className="failed" role="alert">
        {problem}
      </p>
    </section>
  );
}
