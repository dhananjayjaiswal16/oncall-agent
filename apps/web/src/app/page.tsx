import { BreakShop } from "../components/break-shop";
import { LiveIncidentList } from "../components/incident-list";
import Link from "next/link";
import { readConnect, readDemo, readIncidents } from "../lib/api";

export const dynamic = "force-dynamic";

export default async function Home() {
  const [demo, incidents, connect] = await Promise.all([
    readDemo(),
    readIncidents(),
    readConnect(),
  ]);
  return (
    <>
      <h1>Incidents</h1>
      <p className="lead">
        When an alert fires, the agent checks metrics, logs and recent changes, then says what it
        thinks went wrong and what that is based on.
      </p>
      {connect && !connect.hasKey && (
        <p className="panel">
          The agent needs a Gemini API key before it can investigate.{" "}
          <Link href="/connect">Add one</Link>.
        </p>
      )}
      <BreakShop demo={demo} />
      <LiveIncidentList initial={incidents} />
    </>
  );
}
