"use client";

import type { IncidentView } from "@oncall/server/contract";
import type { Operator } from "../lib/api";
import { useLive } from "../lib/use-live";
import { useRefreshWhile } from "../lib/use-refresh";
import { Conclusion } from "./report";
import { Offline, StatusLabel } from "./status";
import { Time } from "./time";
import { Timeline } from "./timeline";

export function Incident({ incident, operator }: { incident: IncidentView; operator: Operator }) {
  return (
    <article>
      <header>
        <h1>{incident.title}</h1>
        <p className="meta">
          <StatusLabel status={incident.status} /> Opened <Time iso={incident.openedAt} />
        </p>
      </header>
      <Conclusion incident={incident} operator={operator} />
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

export function LiveIncident({
  id,
  initial,
  operator,
}: {
  id: string;
  initial: IncidentView | null;
  operator: Operator;
}) {
  const { data, offline } = useLive(`/api/incidents/${id}/events`, initial);
  useRefreshWhile((!data && offline) || Boolean(data && operator.unknown));
  return (
    <>
      <Offline show={offline} />
      {data ? <Incident incident={data} operator={operator} /> : <p>Loading the incident.</p>}
    </>
  );
}
