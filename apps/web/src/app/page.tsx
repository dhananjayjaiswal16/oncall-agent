import { LiveIncidentList } from "../components/incident-list";
import { readIncidents } from "../lib/api";

export const dynamic = "force-dynamic";

export default async function Home() {
  return (
    <>
      <h1>Incidents</h1>
      <p className="lead">
        When an alert fires, the agent checks metrics, logs and recent changes, then says what it
        thinks went wrong and what that is based on.
      </p>
      <LiveIncidentList initial={await readIncidents()} />
    </>
  );
}
