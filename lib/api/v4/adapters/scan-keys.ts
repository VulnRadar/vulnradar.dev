/**
 * Every key a v3 scan body can carry, and what v4 does with it.
 *
 * The v3 handlers spread `result_meta` into the scan they return, so a scan
 * body is whatever the engine happened to store, and a key written tomorrow
 * would reach v3 clients unannounced. v4's Scan is closed: the projection in
 * ./scan.ts sends only the keys this table keeps, in this order, and
 * tests/lib/api/v4/adapters/scan-keys.test.ts fails on any key the engine
 * writes that is missing here, so a new key is a decision, never a leak.
 *
 * The rule for a key nobody decided (spec 7.3): keep it when a first-party
 * client reads it. `readBy` is the evidence, from a read of the dashboard's
 * scanner components, /history, /shared, /host, /compare, /repos, the browser
 * extension, the CLI, the scan-gate Action and the GitLab template. A key
 * the spec lists for the Scan resource is kept even with no reader yet.
 */

export type ScanKeyDecision =
  | { readonly v4: "kept"; readonly readBy: string }
  | { readonly v4: "id"; readonly readBy: string }
  | { readonly v4: "dropped"; readonly why: string };

export const SCAN_KEYS = {
  publicId: {
    v4: "id",
    readBy: "History detail's opaque id; every v4 URL takes it",
  },
  scanPublicId: {
    v4: "id",
    readBy:
      "Scan status result and authenticated scan; the dashboard puts it in ?scan=",
  },
  id: {
    v4: "dropped",
    why: "The numeric primary key. v4 has one scan id, the public one (B1)",
  },
  scanHistoryId: {
    v4: "dropped",
    why: "The numeric primary key under its v3 name (B1)",
  },
  userId: {
    v4: "dropped",
    why: "The owner's account id. The caller already knows who they are; a team reader is not the owner, so /history asks the internal history resolver whether the caller owns the scan",
  },
  teamId: {
    v4: "dropped",
    why: "Single-team alias of teamIds[0], kept in v3 only for old clients",
  },
  url: { v4: "kept", readBy: "Every client" },
  scannedAt: { v4: "kept", readBy: "Every client" },
  duration: { v4: "kept", readBy: "scan-summary, history, extension, CLI" },
  summary: { v4: "kept", readBy: "Every client" },
  findings: { v4: "kept", readBy: "Every client" },
  responseHeaders: {
    v4: "kept",
    readBy: "Response headers panel (scan-result-detail)",
  },
  tags: { v4: "kept", readBy: "scan-tags on the dashboard and history" },
  notes: { v4: "kept", readBy: "History detail notes (scan-actions-menu)" },
  authenticated: {
    v4: "kept",
    readBy: "lib/scanner/history-detail.ts (signed-in scan label)",
  },
  isPublic: { v4: "kept", readBy: "Visibility toggle (scan-actions-menu)" },
  teamIds: { v4: "kept", readBy: "Team picker (scan-actions-menu)" },
  checksRun: { v4: "kept", readBy: "scan-summary, /host" },
  checksErrored: {
    v4: "kept",
    readBy: "Spec 7.3 lists it: a count, with no detail about which checks",
  },
  checkOverrides: {
    v4: "dropped",
    why: "Which admin check overrides the scan ran under, kept so a later diff can tell a hidden check from a fixed one. Operator-only",
  },
  erroredChecks: {
    v4: "dropped",
    why: "Operator-only: names the checks that threw. Staff read it in the admin scan view",
  },
  dangerScore: {
    v4: "kept",
    readBy: "scan-summary, history, /host, extension badge and card",
  },
  siteGrade: { v4: "kept", readBy: "scan-summary, /host" },
  gradeRules: { v4: "kept", readBy: "scan-summary" },
  previousGrade: {
    v4: "dropped",
    why: "No first-party client reads it yet; the grade-change line that will (wave 8e3) keeps it, with its schema and type entries",
  },
  scanners: {
    v4: "dropped",
    why: "Which categories a scan of chosen categories ran, kept so the benchmark can leave the scan out. The client that started the scan already knows what it chose",
  },
  safetyRating: {
    v4: "dropped",
    why: "No first-party client reads it from a scan; the reputation lookup carries the same verdict",
  },
  engineConfidence: { v4: "kept", readBy: "scan-summary, /host, extension" },
  scoreVersion: {
    v4: "dropped",
    why: "Which grade curve scored the scan, so the benchmark and the grade-change line only compare scores from the same curve. Read from the database; no client reads it from a scan body",
  },
  sslGrade: { v4: "kept", readBy: "scan-summary, /host" },
  tlsNotAfter: {
    v4: "dropped",
    why: "Stored for the certificate expiry warnings, which read it from the database; no client reads it from a scan body",
  },
  incomplete: {
    v4: "kept",
    readBy:
      "scan-summary, scan-result-detail, extension popup, CLI, Action, GitLab template",
  },
  pageUnreachable: {
    v4: "kept",
    readBy: "CLI, Action and GitLab template (why the page was not fetched)",
  },
  redirect: { v4: "kept", readBy: "scan-result-detail, extension popup" },
  dnsRecords: { v4: "kept", readBy: "dns-records-panel, /host" },
  subdomains: {
    v4: "kept",
    readBy: "subdomain-discovery, /shared, /host, extension",
  },
  portScan: { v4: "kept", readBy: "port-scan-panel, /host, extension" },
  subdomainsSkipped: { v4: "kept", readBy: "API clients, SDKs" },
  portScanSkipped: { v4: "kept", readBy: "port-scan-panel, SDKs" },
  threatIntel: { v4: "kept", readBy: "threat-intel-panel, /host" },
  scamCheck: {
    v4: "dropped",
    why: "What the scam check made of the site. The owner's own pages read it from an internal route; it is not part of the public contract",
  },
  softwareInventory: {
    v4: "kept",
    readBy: "software-inventory-panel, /host",
  },
  screenshot: {
    v4: "kept",
    readBy:
      "screenshot-panel, /shared; the reference only, the image is a separate cookie-only route",
  },
  aiSummary: { v4: "kept", readBy: "scan-summary, history, /host" },
  diffAgainst: {
    v4: "kept",
    readBy:
      "scan-diff (New and Fixed pills); its numeric previousScanId is not sent",
  },
  authReport: {
    v4: "kept",
    readBy: "dashboard-results (whether the signed-in session held)",
  },
  crawl: {
    v4: "kept",
    readBy:
      "crawl-pages-info, /history, /shared, extension, CLI, Action; page rows go camelCase",
  },
  crawlPage: {
    v4: "kept",
    readBy:
      "scan-result-detail: one page of a crawl, whose DNS, TLS and other host checks are on the crawl's own result",
  },
  page: {
    v4: "dropped",
    why: "Which response the page checks graded (content type, size). Engine context nobody reads",
  },
  pageBlocked: {
    v4: "dropped",
    why: "No reader. incomplete and outcome already say the site refused the scanner",
  },
  target: {
    v4: "kept",
    readBy:
      "the result's target type chip and Change type dialog; type, confidence, label, source and evidence only",
  },
  notApplicable: {
    v4: "kept",
    readBy:
      "the result's not-applicable list; each entry is the finding's id and title with the reason",
  },
  apiQuality: {
    v4: "kept",
    readBy:
      "the API quality grade and its items on an API result; a second grade that never changes the security grade",
  },
  skippedCategories: {
    v4: "dropped",
    why: "Which categories the target type left out of the plan, kept so a later type change can name the ones only a new scan runs. The type change answer carries them",
  },
  partialFindings: {
    v4: "dropped",
    why: "Progress of a running scan. ScanStatus carries it; a Scan is a result",
  },
  timedOutIn: {
    v4: "dropped",
    why: "No reader. failureKind says the scan timed out",
  },
  status: {
    v4: "dropped",
    why: "The job status of a history row. It only decides whether the Scan has an outcome yet",
  },
  persistError: {
    v4: "dropped",
    why: "The raw exception text of a failed save, which can name a table. persisted says it was not saved",
  },
} as const satisfies Record<string, ScanKeyDecision>;

export type ScanKey = keyof typeof SCAN_KEYS;

/** The keys a v4 Scan carries, in the order it carries them. */
export const SCAN_KEPT_KEYS: readonly ScanKey[] = (
  Object.keys(SCAN_KEYS) as ScanKey[]
).filter((key) => SCAN_KEYS[key].v4 === "kept");

/** Where v4's `id` comes from, in order of preference. */
export const SCAN_ID_SOURCES: readonly ScanKey[] = (
  Object.keys(SCAN_KEYS) as ScanKey[]
).filter((key) => SCAN_KEYS[key].v4 === "id");

export function isClassifiedScanKey(key: string): key is ScanKey {
  return Object.prototype.hasOwnProperty.call(SCAN_KEYS, key);
}
