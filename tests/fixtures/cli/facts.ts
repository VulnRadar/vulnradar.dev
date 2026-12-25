/**
 * What the vulnradar CLI does, as cli/ said at dcf52f18, the commit it moved
 * to https://github.com/VulnRadar/vulnradar-cli from. /docs/cli documents
 * these facts in prose, so the tests that hold the page to the CLI read this
 * file now that the source is gone.
 *
 * Each value names the file it was read from in that repository. When the
 * CLI changes one of them, change it here in the same change that updates
 * /docs/cli.
 */

export const CLI_FACTS = {
  /** package.json engines.node */
  enginesNode: ">=22.12.0",
  /** Every flag lib.mjs USAGE lists in its options block, in its order. */
  flags: [
    "--api-key",
    "--api-base",
    "--allow-insecure",
    "--crawl",
    "--max-critical",
    "--max-high",
    "--max-medium",
    "--include-suppressed",
    "--allow-incomplete",
    "--fail-on-incomplete",
    "--timeout",
    "--cancel-on-timeout",
    "--poll-interval",
    "--scanners",
    "--public",
    "--private",
    "--team-id",
    "--report",
    "--out",
    "--apply-triage",
    "--json",
    "--version",
    "--help",
  ],
  /**
   * The keys of lib.mjs INCOMPLETE_LABELS: the areas the CLI can name when a
   * scan reports one as not checked.
   */
  incompleteLabelKeys: [
    "dns",
    "tls",
    "live-fetch",
    "reputation",
    "osv-libraries",
    "active-probes",
    "crawl-time-limit",
    "crawl-quota-limit",
    "crawl-page-limit",
    "crawl-pages-challenged",
    "crawl-named-pages",
    "authenticated-session",
    "page-checks",
    "bot-challenge",
    "page-unreachable",
  ],
  /** lib.mjs BLOCKING_INCOMPLETE: the areas that mean the page was never read. */
  blockingIncomplete: ["bot-challenge", "page-unreachable"],
  /** lib.mjs EXIT */
  exitCodes: {
    OK: 0,
    GATE_FAILED: 1,
    ERROR: 2,
    INCOMPLETE: 3,
    SIGINT: 130,
    SIGTERM: 143,
  },
  /** vulnradar.mjs: the line printed once the scan has started. */
  startedLine: (scanId: string | number, url: string) =>
    `Started scan ${scanId} for ${url}`,
  /** vulnradar.mjs: the line printed with the counts once the scan is done. */
  completeLine: (c: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    total: number;
  }) =>
    `Scan complete: critical=${c.critical} high=${c.high} medium=${c.medium} low=${c.low} total=${c.total}`,
  /** lib.mjs evaluateGate: the reason printed to stderr for a crossed limit. */
  gateReason: (count: number, severity: string, max: number) =>
    `${count} ${severity} finding(s) exceed the max of ${max}`,
} as const;
