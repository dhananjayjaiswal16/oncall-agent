import type { Status } from "@oncall/server/contract";
import { STATUS_LABELS } from "../lib/describe";

export const StatusLabel = ({ status }: { status: Status }) => (
  <span className={`status status-${status}`}>{STATUS_LABELS[status]}</span>
);

export const Offline = ({ show }: { show: boolean }) => (
  <p className="offline" role="status">
    {show ? "Lost contact with the incident API. Trying again." : ""}
  </p>
);
