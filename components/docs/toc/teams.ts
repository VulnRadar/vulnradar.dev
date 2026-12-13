import type { TocItem } from "../docs-types";

/** The sections of /docs/teams, in page order. */
export const toc: TocItem[] = [
  { id: "creating", label: "Set up a team" },
  { id: "plan-limits", label: "Plan limits" },
  { id: "roles", label: "Roles and permissions" },
  { id: "role-ceiling", label: "Role ceiling", level: 2 },
  { id: "invitations", label: "Invitations" },
  { id: "accepting", label: "Accepting an invite", level: 2 },
  { id: "transfer", label: "Transfer ownership" },
  { id: "sharing", label: "Share scans with a team" },
  { id: "team-resources", label: "Webhooks and domains" },
  { id: "limits", label: "Limits and gotchas" },
  { id: "endpoints", label: "API Endpoints" },
  { id: "next", label: "Next" },
];
