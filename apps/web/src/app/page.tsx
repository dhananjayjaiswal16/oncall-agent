import { BreakShop } from "../components/break-shop";
import { LiveIncidentList } from "../components/incident-list";
import { readDemo, readIncidents } from "../lib/api";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [demo, incidents] = await Promise.all([readDemo(), readIncidents()]);
  return (
    <>
      <h1>Incidents</h1>
      <p className="lead">
        When an alert fires, the agent checks metrics, logs and recent changes, then says what it
        thinks went wrong and what that is based on.
      </p>
      <BreakShop demo={demo} />
      <LiveIncidentList initial={incidents} />
    </>
  );
}
