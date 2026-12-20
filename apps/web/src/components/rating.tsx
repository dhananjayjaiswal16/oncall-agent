"use client";

import type { IncidentView, Rating } from "@oncall/server/contract";
import type { Operator } from "../lib/api";
import { reloadPage, useSend } from "../lib/send";

const CHOICES: { rating: Rating; label: string }[] = [
  { rating: "correct", label: "Yes" },
  { rating: "wrong", label: "No" },
];

export function RateReport({ incident, operator }: { incident: IncidentView; operator: Operator }) {
  const { send, sending, problem } = useSend(reloadPage);
  const { id, attempts, rating } = incident;

  if (!operator.signedIn) {
    return rating && <p className="note">The operator marked this report as {rating}.</p>;
  }
  return (
    <div className="rating">
      <span id="rating">Was this report right?</span>
      {CHOICES.map((choice) => (
        <button
          key={choice.rating}
          aria-describedby="rating"
          aria-pressed={rating === choice.rating}
          disabled={sending}
          onClick={() =>
            void send(`/api/incidents/${id}/rating`, "POST", {
              attempt: attempts,
              rating: choice.rating,
            })
          }
        >
          {choice.label}
        </button>
      ))}
      <p className="failed" role="alert">
        {problem}
      </p>
    </div>
  );
}
