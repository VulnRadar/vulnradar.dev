import type { TocItem } from "../docs-types";

/** The sections of /docs/support, in page order. */
export const toc: TocItem[] = [
  { id: "choose", label: "Contact form or ticket" },
  { id: "tickets", label: "Tickets" },
  { id: "open-ticket", label: "Open a ticket", level: 2 },
  { id: "categories-statuses", label: "Categories and statuses", level: 2 },
  { id: "sharing", label: "Share a ticket with a teammate", level: 2 },
  { id: "notifications", label: "Replies and notifications", level: 2 },
  { id: "limits", label: "Limits" },
  { id: "bugs", label: "Bugs and wrong docs pages" },
  { id: "next", label: "Next" },
];
