"use client";

import type { ConnectDetails } from "@oncall/server/contract";
import { useRouter } from "next/navigation";
import { useState, type ChangeEvent, type FormEvent } from "react";
import { reloadPage, useSend } from "../../lib/send";

const MAX_CHARS = 2_000_000;

/** A file too large to send keeps its end, where the recent lines are. */
const newest = (text: string) => (text.length > MAX_CHARS ? text.slice(-MAX_CHARS) : text);
const plainName = (name: string) => name.replace(/[^\w .()-]/g, "_").slice(-100);

export function Uploads({ uploads }: { uploads: ConnectDetails["uploads"] }) {
  const router = useRouter();
  const [pasted, setPasted] = useState("");
  const { send, sending, problem } = useSend(reloadPage);

  async function upload(name: string, content: string) {
    const sent = await send("/api/connect/uploads", "POST", { name, content: newest(content) });
    if (sent) router.refresh();
    return sent;
  }

  async function chooseFiles(event: ChangeEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    for (const file of input.files ?? []) {
      if (!(await upload(plainName(file.name), await file.slice(-MAX_CHARS).text()))) break;
    }
    input.value = "";
  }

  async function paste(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await upload("pasted.log", pasted)) setPasted("");
  }

  async function remove(name: string) {
    if (await send(`/api/connect/uploads/${encodeURIComponent(name)}`, "DELETE")) router.refresh();
  }

  return (
    <section className="panel">
      <h2>Logs</h2>
      {uploads.length ? (
        <ul className="files">
          {uploads.map(({ name, size }) => (
            <li key={name}>
              <span>
                {name} <span className="note">{Math.ceil(size / 1000)} KB</span>
              </span>
              <button disabled={sending} onClick={() => void remove(name)}>
                Remove
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p>No logs yet. Name each file after the service that wrote it.</p>
      )}
      <label htmlFor="files">Upload log files</label>
      <input id="files" type="file" multiple onChange={(event) => void chooseFiles(event)} />
      <form onSubmit={(event) => void paste(event)}>
        <label htmlFor="pasted">Or paste lines here</label>
        <textarea
          id="pasted"
          rows={5}
          value={pasted}
          onChange={(event) => setPasted(event.target.value)}
        />
        <button disabled={sending || !pasted.trim()}>Add pasted lines</button>
      </form>
      <p className="failed" role="alert">
        {problem}
      </p>
    </section>
  );
}

export function Containers({
  found,
  chosen,
}: {
  found: ConnectDetails["containers"];
  chosen: string[];
}) {
  if (!found) {
    return (
      <p>
        Reading containers is switched off. Stop the stack and start it again with{" "}
        <code>docker compose --profile containers up</code>.
      </p>
    );
  }
  return (
    <fieldset>
      <legend>Containers the agent may read</legend>
      {found.map(({ name, image, state }) => (
        <label key={name} className="choice">
          <input
            type="checkbox"
            name="containers"
            value={name}
            defaultChecked={chosen.includes(name)}
          />
          <span>
            {name}{" "}
            <span className="note">
              {image}, {state}
            </span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

export function Monitoring({ settings }: { settings: ConnectDetails["settings"] }) {
  return (
    <>
      <label htmlFor="prometheusUrl">Prometheus address</label>
      <input
        id="prometheusUrl"
        name="prometheusUrl"
        type="url"
        defaultValue={settings.prometheusUrl}
        placeholder="http://localhost:9090"
      />
      <label htmlFor="lokiUrl">Loki address</label>
      <input
        id="lokiUrl"
        name="lokiUrl"
        type="url"
        defaultValue={settings.lokiUrl}
        placeholder="http://localhost:3100"
      />
      <p className="note">
        Either one is enough. Alertmanager can send alerts to{" "}
        <code>http://localhost:4105/webhooks/app</code>.
      </p>
    </>
  );
}
