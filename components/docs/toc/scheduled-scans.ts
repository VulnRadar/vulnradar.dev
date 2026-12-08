import type { TocItem } from "../docs-types";

/** The sections of /docs/scheduled-scans, in page order. */
export const toc: TocItem[] = [
  { id: "create", label: "Create a schedule" },
  { id: "frequencies", label: "Frequencies and plan limits" },
  { id: "downgrade", label: "After a downgrade", level: 2 },
  { id: "timezone", label: "Time of day and timezones" },
  { id: "delivery", label: "Where results go" },
  { id: "control", label: "Pausing, teams, auto-disable" },
  { id: "pause", label: "Pause and resume", level: 2 },
  { id: "auto-disable", label: "Auto-disable on an unsafe target", level: 2 },
  { id: "team", label: "Sharing with a team", level: 2 },
  { id: "limits", label: "Limits and gotchas" },
  { id: "api", label: "The schedules API" },
  { id: "worker", label: "How runs are triggered" },
  { id: "next", label: "Next" },
];
