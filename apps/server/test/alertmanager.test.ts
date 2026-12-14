import { describe, expect, it } from "vitest";
import { parseWebhook } from "../src/incidents/alertmanager.js";

const body = {
  alerts: [{ fingerprint: "ab12", status: "firing", startsAt: "2027-01-01T10:00:00Z" }],
};

describe("parseWebhook", () => {
  it("reads an Alertmanager body", () => {
    expect(parseWebhook(body)[0]).toMatchObject({ fingerprint: "ab12", endsAt: null, labels: {} });
  });

  it("limits sizes and rejects nonsense", () => {
    const long = { alerts: [{ ...body.alerts[0], labels: { a: "x".repeat(9000) } }] };
    expect(parseWebhook(long)[0]!.labels.a).toHaveLength(500);
    for (const bad of [null, {}, { alerts: [] }, { alerts: [null] }, { alerts: [{}] }]) {
      expect(() => parseWebhook(bad)).toThrow();
    }
  });
});
