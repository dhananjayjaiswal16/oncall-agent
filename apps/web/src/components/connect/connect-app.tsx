"use client";

import type { ConnectDetails } from "@oncall/server/contract";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { reloadPage, useSend } from "../../lib/send";
import { Containers, Monitoring, Uploads } from "./sources";

type Source = ConnectDetails["settings"]["source"];

const SOURCES: { value: Source; title: string; note: string }[] = [
  { value: "upload", title: "Upload or paste logs", note: "Works with any application." },
  { value: "containers", title: "Running containers", note: "Live logs of apps in Docker." },
  { value: "monitoring", title: "Prometheus and Loki", note: "Metrics, logs and alerts." },
];

interface Found {
  services: string[];
  metrics: number | null;
}

const describeFound = ({ services, metrics }: Found) =>
  [
    services.length ? `Logs from ${services.join(", ")}.` : "No logs.",
    metrics === null ? "" : `${metrics} metrics.`,
  ]
    .filter(Boolean)
    .join(" ");

function Setup({ details, hasKey }: { details: ConnectDetails; hasKey: boolean }) {
  const { settings, keyHint } = details;
  const [source, setSource] = useState<Source>(settings.source);
  const [result, setResult] = useState("");
  const { send, sending, problem } = useSend(reloadPage);
  const router = useRouter();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setResult("");
    const form = new FormData(event.currentTarget);
    const value = (name: string) => {
      const entry = form.get(name);
      return typeof entry === "string" ? entry.trim() : "";
    };
    const key = value("geminiKey");
    const saved = await send("/api/connect/settings", "PUT", {
      source,
      description: value("description"),
      // Fields of the other sources are not on the page, so what was saved for them is kept.
      containers:
        source === "containers" ? form.getAll("containers").map(String) : settings.containers,
      prometheusUrl: source === "monitoring" ? value("prometheusUrl") : settings.prometheusUrl,
      lokiUrl: source === "monitoring" ? value("lokiUrl") : settings.lokiUrl,
      ...(key ? { geminiKey: key } : {}),
    });
    if (!saved) return;
    router.refresh();
    const tested = await send("/api/connect/test", "POST");
    if (tested) setResult(`Saved. ${describeFound((await tested.json()) as Found)}`);
  }

  return (
    <form className="panel" onSubmit={(event) => void save(event)}>
      <h2>Set up</h2>
      <label htmlFor="geminiKey">Gemini API key</label>
      <input
        id="geminiKey"
        name="geminiKey"
        type="password"
        autoComplete="off"
        placeholder={keyHint ? `saved, ends ${keyHint}` : hasKey ? "set in .env" : ""}
      />
      <p className="note">
        Free from <a href="https://aistudio.google.com">AI Studio</a>. It is stored on this
        computer.
      </p>

      <label htmlFor="description">What is your application?</label>
      <textarea
        id="description"
        name="description"
        rows={3}
        defaultValue={settings.description}
        placeholder="An online shop: a Node API calls a payment service and stores orders in MySQL."
      />

      <fieldset>
        <legend>Where should the agent look?</legend>
        {SOURCES.map(({ value, title, note }) => (
          <label key={value} className="choice">
            <input
              type="radio"
              name="source"
              value={value}
              checked={source === value}
              onChange={() => setSource(value)}
            />
            <span>
              <strong>{title}</strong> <span className="note">{note}</span>
            </span>
          </label>
        ))}
      </fieldset>

      {source === "containers" && (
        <Containers found={details.containers} chosen={settings.containers} />
      )}
      {source === "monitoring" && <Monitoring settings={settings} />}

      <p className="note">
        What the agent reads is sent to Google&apos;s Gemini, and on the free tier Google may use it
        to improve its products. Common secrets are masked first, but do not rely on that.
      </p>
      <button className="primary" disabled={sending}>
        Save and test
      </button>
      <p role="status">{result}</p>
      <p className="failed" role="alert">
        {problem}
      </p>
    </form>
  );
}

function Investigate() {
  const router = useRouter();
  const { send, sending, problem } = useSend(reloadPage);

  async function investigate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const problem = new FormData(event.currentTarget).get("problem");
    const started = await send("/api/connect/investigations", "POST", { problem });
    if (!started) return;
    const { id } = (await started.json()) as { id: number };
    router.push(`/incidents/${id}`);
  }

  return (
    <form className="panel" onSubmit={(event) => void investigate(event)}>
      <h2>Investigate</h2>
      <label htmlFor="problem">What is wrong?</label>
      <textarea
        id="problem"
        name="problem"
        rows={3}
        required
        placeholder="Checkout has been returning errors for the last 20 minutes."
      />
      <button className="primary" disabled={sending}>
        Investigate
      </button>
      <p className="failed" role="alert">
        {problem}
      </p>
    </form>
  );
}

export function ConnectApp({ details, hasKey }: { details: ConnectDetails; hasKey: boolean }) {
  return (
    <>
      <Setup details={details} hasKey={hasKey} />
      {details.settings.source === "upload" && <Uploads uploads={details.uploads} />}
      <Investigate />
    </>
  );
}
