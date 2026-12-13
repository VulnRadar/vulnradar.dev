import type { TocItem } from "../docs-types";

/** The sections of /docs/rate-limits, in page order. */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "limits-by-plan", label: "Daily Quotas by Plan" },
  { id: "resets", label: "When each counter resets", level: 2 },
  { id: "what-spends-what", label: "What spends what", level: 2 },
  { id: "concurrency", label: "Concurrent Scans" },
  { id: "ip-rate-limits", label: "Named Rate Limits" },
  { id: "per-target", label: "The Per-Target Limit" },
  { id: "headers", label: "Rate Limit Headers" },
  { id: "success-headers", label: "On a successful response", level: 2 },
  { id: "handling", label: "Handling 429s" },
  { id: "best-practices", label: "Best Practices" },
];
