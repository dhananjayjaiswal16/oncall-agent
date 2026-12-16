"use client";

import type { IncidentView } from "@oncall/server/contract";
import { useLive } from "../lib/use-live";
import { useRefreshWhile } from "../lib/use-refresh";
import { Conclusion } from "./report";
import { Offline, StatusLabel } from "./status";
import { Time } from "./time";
import { Timeline } from "./timeline";

export function Incident({ incident }: { incident: IncidentView }) {
  return (
    <article>
      <header>
        <h1>{incident.title}</h1>
        <p className="meta">
          <StatusLabel status={incident.status} /> Opened <Time iso={incident.openedAt} />
        </p>
      </header>
      <Conclusion incident={incident} />
      <h2>What happened</h2>
      <Timeline incident={incident} />
      {incident.modelCalls !== null && (
        <p className="note">
          The report took {incident.modelCalls} model requests and {incident.tokens} tokens.
        </p>
      )}
    </article>
  );
}

export function LiveIncident({ id, initial }: { id: string; initial: IncidentView | null }) {
  const { data, offline } = useLive(`/api/incidents/${id}/events`, initial);
  useRefreshWhile(!data && offline);
  return (
    <>
      <Offline show={offline} />
      {data ? <Incident incident={data} /> : <p>Loading the incident.</p>}
    </>
  );
}
