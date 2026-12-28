import type { TocItem } from "../docs-types";

/** The sections of /docs/sharing, in page order. */
export const toc: TocItem[] = [
  { id: "who-can-see", label: "Who can see your scan results" },
  { id: "unverified-sites", label: "Sites nobody verified", level: 2 },
  { id: "share-links", label: "Share one scan with a link" },
  { id: "expiry", label: "Expiry and revocation", level: 2 },
  { id: "who-can-publish", label: "Who can publish a link", level: 2 },
  { id: "managing-links", label: "Managing your links", level: 2 },
  { id: "public-scans", label: "The Public Scans directory" },
  { id: "listing-default", label: "What sets the listing switch", level: 2 },
  { id: "host-reports", label: "Per-host reports" },
  { id: "host-trend", label: "The danger-score trend", level: 2 },
  { id: "assets", label: "Assets and attack surface" },
  { id: "assets-hosts", label: "Assets: hosts you have scanned", level: 2 },
  { id: "attack-surface", label: "Attack surface: verified domains", level: 2 },
  {
    id: "domain-owner-controls",
    label: "Verified domains and site-owner controls",
  },
  { id: "badges", label: "Security badges" },
  { id: "badge-scope", label: "Your scans or anyone's", level: 2 },
  { id: "limits", label: "Limits and gotchas" },
  { id: "next", label: "Next" },
];
