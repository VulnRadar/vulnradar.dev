/**
 * Sections that left a docs page for another one, keyed by the page the reader
 * lands on and then by the hash (without the #).
 *
 * A fragment never reaches the server, so next.config cannot redirect
 * /docs/api#post-keys. It does survive a 308, which is why a retired page's
 * anchors are keyed on the redirect's destination rather than on the old URL.
 */
export const MOVED_ANCHORS: Record<string, Record<string, string>> = {
  // The home became a router of three paths, so the sections it used to carry
  // forward to the page that owns each one. #documentation was the list of
  // every page, which the sidebar and the shelf on the home now replace.
  "/docs": {
    "quick-start": "/docs/quickstart",
    coverage: "/docs/checks",
    "exclude-from-scan": "/docs/scanning#robots",
    support: "/docs/support",
    documentation: "/docs",
  },
  // The support ticket sections left the triage guide for their own page.
  // tickets-api has no section on the new page: the endpoints are session-only,
  // so the support page says to manage tickets in the app.
  // The reference keeps the operations and what is true of all of them. The
  // samples, the CI guide, the limits, the error table and the habits each
  // went to the page that owns them. The cards for routes the web app owns
  // keep their ids under #moved-to-internal and are not listed here.
  "/docs/api": {
    "code-examples": "/docs/api/quickstart#steps",
    "ci-cd": "/docs/ci",
    "rate-limiting": "/docs/rate-limits",
    "error-handling": "/docs/api/errors",
    "best-practices": "/docs/api/quickstart#before-you-ship",
    // The v3 card for editing one, now under the supported operations.
    "patch-webhooks-id": "/docs/api#patch-webhooks",
  },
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
  // The self-hosting page was cut to the install path: TLS, Stripe, AI,
  // renaming and the checklist went to the production page, and backups,
  // upgrades and the key rotation to the upgrades page.
  //
  // /docs/setup is retired with a 308 to this page, so its anchors are keyed
  // here too. The ones the install page has an id for are not listed, because
  // that section answers first: overview, prerequisites, health, troubleshooting
  // and docker. The rest of the setup guide is now the run-from-source steps
  // on /docs/contributing.
  "/docs/self-hosting": {
    tls: "/docs/self-hosting/production#tls",
    stripe: "/docs/self-hosting/production#stripe",
    ai: "/docs/self-hosting/production#ai",
    renaming: "/docs/self-hosting/production#renaming",
    security: "/docs/self-hosting/production#checklist",
    backups: "/docs/self-hosting/upgrades#backups",
    "key-rotation": "/docs/self-hosting/upgrades#key-rotation",
    updates: "/docs/self-hosting/upgrades#upgrade",
    "in-app-updater": "/docs/self-hosting/upgrades#in-app-updater",
    installation: "/docs/contributing#clone",
    database: "/docs/contributing#database",
    environment: "/docs/contributing#env",
    config: "/docs/contributing#env",
    running: "/docs/contributing#run",
    verification: "/docs/contributing#verify",
    deployment: "/docs/self-hosting/production#node-host",
    migration: "/docs/self-hosting/upgrades#migration",
    version: "/docs/self-hosting/upgrades#version",
  },
  // /docs/developers is retired with a 308 to this page. Its SDK sections went
  // to /docs/sdk in an earlier move, and the rest is here under new ids.
  "/docs/contributing": {
    "finding-types": "/docs/sdk#finding-types",
    "building-sdks": "/docs/sdk#building-sdks",
    "sdk-checklist": "/docs/sdk#sdk-checklist",
    prerequisites: "/docs/contributing#before",
    "quick-start": "/docs/contributing#run-from-source",
    contributing: "/docs/contributing#open-source",
  },
  // The self-hosting checklist lived here once and demoted the first admin
  // with SQL. The production page has the one checklist.
  "/docs/config": {
    checklist: "/docs/self-hosting/production#checklist",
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
