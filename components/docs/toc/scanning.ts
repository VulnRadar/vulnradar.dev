import type { TocItem } from "../docs-types";

/** The sections of /docs/scanning, in page order. */
export const toc: TocItem[] = [
  { id: "modes", label: "Quick, Deep and Bulk" },
  { id: "bulk", label: "Bulk scanning" },
  { id: "options", label: "Options on the scan form" },
  { id: "panels", label: "What the result panels show" },
  { id: "authentication", label: "Scanning behind a login" },
  { id: "spec-import", label: "Importing targets from an API spec" },
  { id: "robots", label: "Keeping pages out of a scan" },
  { id: "sends-and-refuses", label: "What the scanner sends and refuses" },
  { id: "sends", label: "What it sends", level: 2 },
  { id: "refuses", label: "What it refuses", level: 2 },
  { id: "not-tested", label: "What it does not test" },
  { id: "next", label: "Next" },
];
