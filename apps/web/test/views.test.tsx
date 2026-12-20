import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Incident } from "../src/components/incident.js";
import { IncidentList } from "../src/components/incident-list.js";
import { view } from "./support/incidents.js";

const nobody = { enabled: true, signedIn: false };
const operator = { enabled: true, signedIn: true };
const render = (element: React.ReactElement) => renderToStaticMarkup(element);

describe("an incident", () => {
  it("shows progress while it is investigated", () => {
    const html = render(
      <Incident incident={view({ status: "investigating", attempts: 1 })} operator={nobody} />,
    );
    expect(html).toContain("The agent is investigating");
    expect(html).toContain("1 check so far");
    expect(html).toContain("HighErrorRate fired on gateway");
    expect(html).toContain("+45 s");
    expect(html).toContain("Deciding what to check next");
  });

  it("links the report's evidence to the check it came from", () => {
    const report = {
      cause: "Release 1.1.0 breaks orders",
      category: "bad_deploy",
      service: "orders",
      action: "rollback",
      evidence: [{ call: "c1", finding: "1.1.0 went out just before" }],
      confidence: "high",
      suggestedAction: "Roll back to 1.0.0",
    } as const;
    const html = render(
      <Incident
        operator={nobody}
        incident={view({
          status: "reported",
          report: { ...report, evidence: [...report.evidence] },
        })}
      />,
    );
    expect(html).toContain('href="#step-c1"');
    expect(html).toContain('id="step-c1" class="cited"');
    expect(html).toContain("Bad deployment");
    expect(html).not.toContain("Deciding what to check next");
  });

  it("never treats tool output as markup", () => {
    expect(render(<Incident incident={view()} operator={nobody} />)).not.toContain("<script>");
  });

  it("explains an empty list", () => {
    expect(render(createElement(IncidentList, { incidents: [] }))).toContain("No incidents yet");
  });

  const proposing = view({
    status: "reported",
    attempts: 1,
    report: {
      cause: "bad release",
      category: "bad_deploy",
      service: "orders",
      action: "rollback",
      evidence: [{ call: "c1", finding: "seen" }],
      confidence: "high",
      suggestedAction: "roll back",
    },
    proposal: { kind: "rollback", service: "orders", attempt: 1 },
  });

  it("offers approval to the operator only", () => {
    const signedIn = render(<Incident incident={proposing} operator={operator} />);
    expect(signedIn).toContain("Approve: roll back orders");
    expect(signedIn).toContain("Was this report right?");

    const visitor = render(<Incident incident={proposing} operator={nobody} />);
    expect(visitor).not.toContain("Approve:");
    expect(visitor).toContain('href="/login?next=/incidents/1"');
    expect(visitor).not.toContain("Was this report right?");

    const off = { enabled: false, signedIn: false };
    expect(render(<Incident incident={proposing} operator={off} />)).toContain("switched off");
  });

  it("shows what was done and whether it helped", () => {
    const html = render(
      <Incident
        operator={nobody}
        incident={view({
          status: "resolved",
          resolvedAt: "2027-01-01T10:03:00.000Z",
          actions: [
            {
              id: 1,
              attempt: 1,
              kind: "rollback",
              service: "orders",
              status: "succeeded",
              approvedAt: "2027-01-01T10:01:00.000Z",
              expiresAt: "2027-01-01T10:06:00.000Z",
              finishedAt: "2027-01-01T10:01:01.000Z",
              detail: "done",
            },
          ],
        })}
      />,
    );
    expect(html).toContain("Rolled back orders");
    expect(html).toContain("The alerts cleared");
  });
});
