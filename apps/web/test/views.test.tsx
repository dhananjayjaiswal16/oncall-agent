import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Incident } from "../src/components/incident.js";
import { IncidentList } from "../src/components/incident-list.js";
import { view } from "./support/incidents.js";

const render = (element: React.ReactElement) => renderToStaticMarkup(element);

describe("an incident", () => {
  it("shows progress while it is investigated", () => {
    const html = render(<Incident incident={view({ status: "investigating", attempts: 1 })} />);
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
    expect(render(<Incident incident={view()} />)).not.toContain("<script>");
  });

  it("explains an empty list", () => {
    expect(render(createElement(IncidentList, { incidents: [] }))).toContain("No incidents yet");
  });
});
