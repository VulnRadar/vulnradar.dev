import type { TocItem } from "../docs-types";

/**
 * The sections of /docs/api, in page order. The operation entries are the
 * cards, labelled with the OpenAPI document's own summaries:
 * tests/app/docs/api-reference.test.ts builds the cards from the document and
 * fails when an id or a label here differs from one of them.
 */
export const toc: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "authentication", label: "Authentication" },
  { id: "finding-object", label: "The finding object" },
  { id: "endpoints", label: "Endpoints" },
  { id: "post-scan", label: "Start a scan", level: 2 },
  {
    id: "get-scan-status",
    label: "Get a scan's progress and result",
    level: 2,
  },
  { id: "delete-scan-status", label: "Cancel a scan", level: 2 },
  {
    id: "post-scan-authenticated",
    label: "Scan a page behind a login",
    level: 2,
  },
  { id: "post-scan-bulk", label: "Start a scan of several URLs", level: 2 },
  { id: "post-scan-crawl", label: "Start a crawl", level: 2 },
  {
    id: "post-scan-crawl-discover",
    label: "List the pages a crawl would scan",
    level: 2,
  },
  { id: "post-scan-discover", label: "Find subdomains", level: 2 },
  {
    id: "get-scan-discover-progress",
    label: "Follow a subdomain discovery",
    level: 2,
  },
  { id: "post-scan-verify", label: "AI-check a scan's findings", level: 2 },
  {
    id: "post-scan-verify-batch",
    label: "AI-check findings you send",
    level: 2,
  },
  { id: "get-scan-reputation", label: "Look up a host's reputation", level: 2 },
  { id: "get-history", label: "List scan history", level: 2 },
  { id: "get-history-id", label: "Get one scan", level: 2 },
  {
    id: "patch-history-id",
    label: "Update a scan's notes, visibility or teams",
    level: 2,
  },
  { id: "delete-history-id", label: "Delete one scan", level: 2 },
  { id: "delete-history", label: "Clear all scan history", level: 2 },
  { id: "get-history-id-report", label: "Export a scan report", level: 2 },
  {
    id: "post-history-summary",
    label: "Summarise a scan in plain English",
    level: 2,
  },
  { id: "get-history-id-compare", label: "Compare two scans", level: 2 },
  {
    id: "get-history-id-screenshot",
    label: "Get a scan's screenshot",
    level: 2,
  },
  {
    id: "patch-history-id-findings-findingId",
    label: "Set what you did about a finding",
    level: 2,
  },
  { id: "post-history-id-share", label: "Make a share link", level: 2 },
  { id: "delete-history-id-share", label: "Remove a share link", level: 2 },
  { id: "post-history-id-tags", label: "Add a tag to a scan", level: 2 },
  {
    id: "delete-history-id-tags-tag",
    label: "Remove a tag from a scan",
    level: 2,
  },
  { id: "get-badges", label: "List your badges", level: 2 },
  { id: "post-badges", label: "Make a badge for a site", level: 2 },
  { id: "patch-badges-token", label: "Change a badge", level: 2 },
  { id: "delete-badges-token", label: "Turn a badge off", level: 2 },
  { id: "get-schedules", label: "List your scheduled scans", level: 2 },
  { id: "post-schedules", label: "Make a scheduled scan", level: 2 },
  {
    id: "patch-schedules",
    label: "Change, pause or resume a schedule",
    level: 2,
  },
  { id: "delete-schedules", label: "Delete a schedule", level: 2 },
  { id: "get-webhooks", label: "List your webhooks", level: 2 },
  { id: "post-webhooks", label: "Make a webhook", level: 2 },
  {
    id: "patch-webhooks",
    label: "Change, pause or resume a webhook",
    level: 2,
  },
  { id: "delete-webhooks", label: "Delete a webhook", level: 2 },
  { id: "get-webhooks-deliveries", label: "See what a webhook sent", level: 2 },
  { id: "get-domains", label: "List your domains", level: 2 },
  { id: "post-domains", label: "Add a domain", level: 2 },
  { id: "post-domains-verify", label: "Check a domain's DNS record", level: 2 },
  { id: "get-auth-me", label: "Identify the API key", level: 2 },
  { id: "get-finding-types", label: "List finding types", level: 2 },
  { id: "get-billing-plan-limits", label: "List plan limits", level: 2 },
  { id: "post-demo-scan", label: "Run a demo scan", level: 2 },
  { id: "get-openapi.json", label: "Get this document", level: 2 },
  { id: "get-api-health-ready", label: "Readiness check", level: 2 },
  { id: "get-api-health", label: "API versions and client releases", level: 2 },
  { id: "status-codes", label: "Status codes" },
  { id: "moved-to-internal", label: "Moved to internal" },
];
