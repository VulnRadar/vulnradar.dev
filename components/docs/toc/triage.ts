import type { TocItem } from "../docs-types";

/** The sections of /docs/triage, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "remediation", label: "Track a finding to fixed" },
  { id: "statuses", label: "Statuses", level: 2 },
  { id: "tracking-fields", label: "Assignee, note, due date", level: 2 },
  { id: "rescans", label: "Surviving rescans", level: 2 },
  { id: "bulk", label: "Bulk actions", level: 2 },
  { id: "remediation-api", label: "Remediation API", level: 2 },
  { id: "false-positives", label: "False positives" },
  { id: "compare", label: "Comparing two scans" },
  { id: "limits", label: "Limits and gotchas" },
  { id: "next", label: "Next" },
];
