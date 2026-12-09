import type { TocItem } from "../docs-types";

/** The sections of /docs/alerts, in page order. */
export const toc: TocItem[] = [
  { id: "discord", label: "Send scan alerts to Discord" },
  { id: "slack", label: "Send them to Slack" },
  { id: "teams", label: "Send them to Microsoft Teams" },
  { id: "generic", label: "Send them to your own endpoint" },
  { id: "email", label: "Email alerts" },
  { id: "limits", label: "Limits and gotchas" },
  { id: "next", label: "Next" },
];
