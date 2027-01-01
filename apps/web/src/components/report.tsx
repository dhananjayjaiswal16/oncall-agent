import type { IncidentView, Report } from "@oncall/server/contract";
import type { Operator } from "../lib/api";
import { ACTION_LABELS, CATEGORY_LABELS, CONFIDENCE_LABELS, describeStep } from "../lib/describe";
import { RateReport } from "./rating";
import { Remedy } from "./remedy";

function Findings({ report, steps }: { report: Report; steps: IncidentView["steps"] }) {
  return (
    <ul className="findings">
      {report.evidence.map(({ call, finding }, index) => {
        const at = steps.findIndex((step) => step.call === call);
        const step = steps[at];
        return (
          <li key={index}>
            <p>{finding}</p>
            {step && (
              <a href={`#step-${call}`}>
                Check {at + 1}: {describeStep(step.tool, step.args).title}
              </a>
            )}
          </li>
        );
      })}
    </ul>
  );
}

function ReportPanel({
  report,
  incident,
  operator,
}: {
  report: Report;
  incident: IncidentView;
  operator: Operator;
}) {
  return (
    <section className="panel" aria-labelledby="cause">
      <h2 id="cause">{report.cause}</h2>
      <dl className="verdict">
        <div>
          <dt>Kind of problem</dt>
          <dd>{CATEGORY_LABELS[report.category]}</dd>
        </div>
        <div>
          <dt>Starts in</dt>
          <dd>{report.service === "none" ? "No service" : report.service}</dd>
        </div>
        <div>
          <dt>Confidence</dt>
          <dd>{CONFIDENCE_LABELS[report.confidence]}</dd>
        </div>
      </dl>
      <h3>Suggested next step: {ACTION_LABELS[report.action].toLowerCase()}</h3>
      <p>{report.suggestedAction}</p>
      <p className="note">
        {incident.source === "app"
          ? "The agent only reads. Nothing here can change your application."
          : "The agent only reads. Changing anything takes your approval."}
      </p>
      <Remedy incident={incident} operator={operator} />
      <h3>Evidence</h3>
      <Findings report={report} steps={incident.steps} />
      <RateReport incident={incident} operator={operator} />
    </section>
  );
}

function Progress({ status, steps, attempts, failure }: IncidentView) {
  const checks = `${steps.length} ${steps.length === 1 ? "check" : "checks"} so far`;
  const [heading, detail] =
    status === "investigating"
      ? ["The agent is investigating", attempts > 1 ? `Attempt ${attempts}, ${checks}` : checks]
      : status === "open"
        ? ["Waiting for the agent", "It starts shortly, if the worker is running."]
        : ["No report", failure ?? ""];
  return (
    <section className="panel" aria-live="polite">
      <h2>{heading}</h2>
      <p>{detail}</p>
    </section>
  );
}

export const Conclusion = ({
  incident,
  operator,
}: {
  incident: IncidentView;
  operator: Operator;
}) =>
  incident.report ? (
    <ReportPanel report={incident.report} incident={incident} operator={operator} />
  ) : (
    <Progress {...incident} />
  );
