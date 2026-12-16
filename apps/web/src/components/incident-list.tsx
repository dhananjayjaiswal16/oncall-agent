"use client";

import type { IncidentSummary } from "@oncall/server/contract";
import Link from "next/link";
import { outcome } from "../lib/describe";
import { useLive } from "../lib/use-live";
import { Offline, StatusLabel } from "./status";
import { Time } from "./time";

export function IncidentList({ incidents }: { incidents: IncidentSummary[] }) {
  if (!incidents.length) {
    return (
      <div className="panel">
        <p>No incidents yet.</p>
        <p>
          Break something in the demo shop, and the alert it raises will appear here. For example:
        </p>
        <pre>curl -X POST http://127.0.0.1:4101/admin/faults/bad-deploy</pre>
      </div>
    );
  }
  return (
    <ul className="incidents">
      {incidents.map((incident) => (
        <li key={incident.id}>
          <Link href={`/incidents/${incident.id}`}>
            <StatusLabel status={incident.status} />
            <span className="incident-title">{incident.title}</span>
            <span className="incident-opened">
              <Time iso={incident.openedAt} />
            </span>
            <span className="incident-outcome">{outcome(incident)}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

export function LiveIncidentList({ initial }: { initial: IncidentSummary[] | null }) {
  const { data, offline } = useLive("/api/incidents/events", initial);
  return (
    <>
      <Offline show={offline} />
      {data ? <IncidentList incidents={data} /> : <p>Loading incidents.</p>}
    </>
  );
}
