/**
 * Sections that left a docs page for another one, keyed by the page the reader
 * lands on and then by the hash (without the #).
 *
 * A fragment never reaches the server, so next.config cannot redirect
 * /docs/api#post-keys. It does survive a 308, which is why a retired page's
 * anchors are keyed on the redirect's destination rather than on the old URL.
 */
export const MOVED_ANCHORS: Record<string, Record<string, string>> = {
  // The support ticket sections left the triage guide for their own page.
  // tickets-api has no section on the new page: the endpoints are session-only,
  // so the support page says to manage tickets in the app.
  "/docs/triage": {
    tickets: "/docs/support#tickets",
    "open-ticket": "/docs/support#open-ticket",
    "categories-statuses": "/docs/support#categories-statuses",
    sharing: "/docs/support#sharing",
    notifications: "/docs/support#notifications",
    "tickets-api": "/docs/support#tickets",
  },
  // Comparing two scans is part of tracking findings, so it left sharing.
  // overview and redaction folded into the one table that says who sees what.
  "/docs/sharing": {
    compare: "/docs/triage#compare",
    overview: "/docs/sharing#who-can-see",
    redaction: "/docs/sharing#who-can-see",
  },
  // Bulk scanning is a way to scan, so it moved to the scanning guide.
  "/docs/scheduled-scans": {
    bulk: "/docs/scanning#bulk",
    overview: "/docs/scheduled-scans#create",
  },
  "/docs/teams": {
    overview: "/docs/teams#creating",
  },
  // Adding a Discord or Slack webhook is an alert setup, so it went to the
  // alerts guide. The management section listed session-only endpoints and is
  // now one sentence in the overview.
  "/docs/webhooks": {
    "supported-platforms": "/docs/alerts#discord",
    endpoints: "/docs/webhooks#overview",
  },
};

/** Where this path and location hash should forward to, if anywhere. */
export function resolveMovedAnchor(
  pathname: string,
  hash: string,
  table: Record<string, Record<string, string>> = MOVED_ANCHORS,
): string | undefined {
  const key = hash.replace(/^#/, "");
  if (!key) return undefined;
  const page = table[pathname];
  return page && Object.hasOwn(page, key) ? page[key] : undefined;
}
