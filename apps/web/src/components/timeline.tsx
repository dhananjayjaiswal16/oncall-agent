import type { IncidentView } from "@oncall/server/contract";
import { describeAction, describeStep, elapsed, readable } from "../lib/describe";
import { JsonView } from "./json-view";

type Step = IncidentView["steps"][number];

function StepEntry({ step, since, cited }: { step: Step; since: string; cited: boolean }) {
  const { title, code } = describeStep(step.tool, step.args);
  return (
    <li id={`step-${step.call}`} className={cited ? "cited" : undefined}>
      <span className="elapsed">{elapsed(since, step.createdAt)}</span>
      <div>
        <p className="entry-title">{title}</p>
        {code && <code>{code}</code>}
        {step.failed && <p className="failed">This check did not work.</p>}
        {cited && <p className="used">Used as evidence</p>}
        <details>
          <summary>What came back</summary>
          <JsonView text={readable(step.output)} />
        </details>
      </div>
    </li>
  );
}

function alertTitle({ fingerprint, labels }: IncidentView["alerts"][number]) {
  if (fingerprint.startsWith("reported-")) return "You reported a problem";
  return labels.service
    ? `${labels.alertname} fired on ${labels.service}`
    : `${labels.alertname} fired`;
}

/** What happened, in order, counted from the first alert. */
export function Timeline({ incident }: { incident: IncidentView }) {
  const { alerts, steps, report, status } = incident;
  const since = alerts[0]?.startsAt ?? incident.openedAt;
  const cited = new Set(report?.evidence.map((item) => item.call));

  return (
    <ol className="timeline">
      {alerts.map((alert) => (
        <li key={`${alert.fingerprint} ${alert.startsAt}`} className="alert-entry">
          <span className="elapsed">{elapsed(since, alert.startsAt)}</span>
          <div>
            <p className="entry-title">
              {alertTitle(alert)}
              {alert.status === "resolved" && ", since resolved"}
            </p>
            <p>{alert.annotations.summary}</p>
          </div>
        </li>
      ))}
      {steps.map((step) => (
        <StepEntry key={step.call} step={step} since={since} cited={cited.has(step.call)} />
      ))}
      {incident.actions.map((action) => {
        const { title, note } = describeAction(action);
        return (
          <li key={action.id} className={`action-${action.status}`}>
            <span className="elapsed">{elapsed(since, action.approvedAt)}</span>
            <div>
              <p className="entry-title">{title}</p>
              <p className={action.status === "failed" ? "failed" : "note"}>{note}</p>
            </div>
          </li>
        );
      })}
      {incident.resolvedAt && (
        <li className="cleared">
          <span className="elapsed">{elapsed(since, incident.resolvedAt)}</span>
          <div>
            <p className="entry-title">The alerts cleared</p>
          </div>
        </li>
      )}
      {status === "investigating" && (
        <li className="working">
          <span className="elapsed" />
          <p>Deciding what to check next</p>
        </li>
      )}
    </ol>
  );
}
