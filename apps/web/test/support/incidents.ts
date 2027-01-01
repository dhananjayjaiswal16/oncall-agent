import type { IncidentSummary, IncidentView } from "@oncall/server/contract";

export const summary = (extra: Partial<IncidentSummary> = {}): IncidentSummary => ({
  id: 1,
  title: "HighErrorRate on gateway",
  status: "open",
  openedAt: "2027-01-01T10:00:20.000Z",
  updatedAt: "2027-01-01T10:00:20.000Z",
  resolvedAt: null,
  attempts: 0,
  report: null,
  failure: null,
  modelCalls: null,
  tokens: null,
  rating: null,
  source: "demo",
  ...extra,
});

export const view = (extra: Partial<IncidentView> = {}): IncidentView => ({
  ...summary(),
  actions: [],
  proposal: null,
  alerts: [
    {
      fingerprint: "a",
      status: "firing",
      startsAt: "2027-01-01T10:00:00.000Z",
      endsAt: null,
      labels: { alertname: "HighErrorRate", service: "gateway" },
      annotations: { summary: "Many requests are failing" },
    },
  ],
  steps: [
    {
      call: "c1",
      tool: "list_changes",
      args: {},
      output: '["<script>alert(1)</script>"]',
      failed: false,
      createdAt: "2027-01-01T10:00:45.000Z",
    },
  ],
  ...extra,
});
