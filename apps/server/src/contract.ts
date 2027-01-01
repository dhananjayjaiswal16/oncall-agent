/** What the API sends, for its clients. Types only: nothing here exists at run time. */
import type { Incident, IncidentDetail } from "./incidents/incident.js";

type Wire<T> = T extends Date
  ? string
  : T extends (infer Item)[]
    ? Wire<Item>[]
    : T extends object
      ? { [Key in keyof T]: Wire<T[Key]> }
      : T;

export type IncidentSummary = Wire<Incident>;
export type IncidentView = Wire<IncidentDetail>;
export type Status = IncidentSummary["status"];
export type { Report } from "@oncall/agent/report";
export type DemoState = Wire<
  { enabled: false } | Awaited<ReturnType<import("./demo/demo.service.js").DemoService["state"]>>
>;
export type ActionRecord = IncidentView["actions"][number];
export type Proposal = NonNullable<IncidentView["proposal"]>;
export type Rating = NonNullable<IncidentSummary["rating"]>;
export type ConnectSummary = Wire<
  Awaited<ReturnType<import("./connect/connect.service.js").ConnectService["summary"]>>
>;
export type ConnectDetails = Wire<
  Awaited<ReturnType<import("./connect/connect.service.js").ConnectService["details"]>>
>;
