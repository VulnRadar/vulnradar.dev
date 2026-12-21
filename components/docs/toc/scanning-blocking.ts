import type { TocItem } from "../docs-types";

/** The sections of /docs/scanning/blocking, in page order. */
export const toc: TocItem[] = [
  { id: "user-agent", label: "What to match on" },
  { id: "robots", label: "robots.txt" },
  { id: "rules", label: "Ready-to-paste rules" },
  { id: "cloudflare", label: "Cloudflare", level: 2 },
  { id: "nginx", label: "nginx", level: 2 },
  { id: "apache", label: "Apache", level: 2 },
  { id: "hosted", label: "On vulnradar.dev" },
  { id: "needs-proof", label: "What needs proof you own the site" },
  { id: "limits", label: "What blocking cannot do" },
  { id: "abuse", label: "Reporting abuse" },
  { id: "next", label: "Next" },
];
