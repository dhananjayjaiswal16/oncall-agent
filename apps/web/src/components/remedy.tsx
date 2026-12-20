"use client";

import type { IncidentView, Proposal } from "@oncall/server/contract";
import Link from "next/link";
import { useState } from "react";
import type { Operator } from "../lib/api";
import { REMEDY_WORDS } from "../lib/describe";
import { reloadPage, useSend } from "../lib/send";

function Approve({ incidentId, proposal }: { incidentId: number; proposal: Proposal }) {
  const [confirming, setConfirming] = useState(false);
  const { send, sending, problem } = useSend(reloadPage);
  const label = `${REMEDY_WORDS[proposal.kind].act} ${proposal.service}`;

  async function approve() {
    await send(`/api/incidents/${incidentId}/actions`, "POST", proposal);
    setConfirming(false);
  }

  return (
    <div className="remedy">
      {confirming ? (
        <>
          <p>This changes the running system. {label} now?</p>
          <button className="primary" disabled={sending} onClick={() => void approve()}>
            {label}
          </button>
          <button onClick={() => setConfirming(false)}>Cancel</button>
        </>
      ) : (
        <button className="primary" onClick={() => setConfirming(true)}>
          Approve: {label.toLowerCase()}
        </button>
      )}
      <p className="failed" role="alert">
        {problem}
      </p>
    </div>
  );
}

/** What the operator can do about the report's suggestion. */
export function Remedy({ incident, operator }: { incident: IncidentView; operator: Operator }) {
  const { proposal, id } = incident;
  if (!proposal || operator.unknown) return null;
  if (!operator.enabled) {
    return <p className="note">Approvals are switched off on this server.</p>;
  }
  if (!operator.signedIn) {
    return (
      <p>
        <Link href={`/login?next=/incidents/${id}`}>Sign in to approve it</Link>
      </p>
    );
  }
  return <Approve key={proposal.attempt} incidentId={id} proposal={proposal} />;
}
