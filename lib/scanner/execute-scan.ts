/**
 * Single-URL scan execution: the background job body for POST
 * /api/v3/scan.
 *
 * Split out of app/api/v3/scan/route.ts because a Next.js route file may
 * only export the handful of names Next recognizes (GET, POST, etc.) —
 * anything else fails the route's generated type check. Living here also
 * means the tests exercise the exact function the route dispatches
 * fire-and-forget, instead of racing a detached promise.
 */

import {
  PAGE_CHECKS_INCOMPLETE,
  dedupeScanFindings,
  getPlannedSyncCategories,
  noPageChecks,
  refusedPageChecks,
  runSyncChecksYielding,
} from "./engine";
import { startAsyncPhase } from "./async-phase";
import type { ProvenTarget } from "@/lib/domains/target-proof";
import { getPlannedAsyncBranches } from "./async-checks";
import { classifyRedirect } from "./scan-target-classify";
import { classifyTarget } from "./target-type";
import {
  FULL_PROFILE,
  chosenTarget,
  detectedTarget,
  effectiveScanners,
  splitNotApplicable,
  type ScanProfile,
} from "./scan-profile";
import { HAS_SCHEME, canonicalScanUrl } from "./scan-identity";
import { parsedFormOf } from "./canonical-url";
import { BOT_CHALLENGE_INCOMPLETE, detectBotChallenge } from "./bot-challenge";
import { detectUnusablePage, isCredentialRefusal } from "./response-classifier";
import { describeResponse } from "./response-scope";
import { SCANNER_UA } from "./user-agent";
import { readSslGrade, readTlsNotAfter } from "./ssl-grade";
import { readThreatIntel } from "./reputation-lookup";
import { readPage, scamCheckForScan } from "./scam/check";
import { domainAge } from "./scam/domain-age";
import { readDnsRecords } from "./dns-records";
import {
  readSubdomains,
  autoDiscoverSubdomains,
  saveLateSubdomains,
} from "./subdomain-auto";
import {
  createProgressTracker,
  startWatchdog,
  finalizeScanSuccess,
  finalizeScanFailure,
  markScanRunning,
  ScanCancelledError,
  getCancelSignal,
  clearCancel,
  isCancelled,
  requestSignal,
} from "./scan-jobs";
import { SCAN_CANCELLED_MESSAGE } from "./failure-messages";
import {
  PAGE_UNREACHABLE_INCOMPLETE,
  ScanTargetError,
  classifyTargetFailure,
  pageUnreachableFrom,
  type PageUnreachable,
} from "./target-failure";
import type {
  Category,
  NotApplicableFinding,
  TargetType,
  Vulnerability,
} from "./types";
import { SEVERITY_PRIORITY } from "@/lib/config/constants";
import pool from "@/lib/database/db";
import {
  resultMetaIsIncomplete,
  scoreOptionsOf,
  scoreFindings,
  scoreMeta,
} from "./score-findings";
import type { SiteGrade } from "./site-grade";
import { getFalsePositiveIds } from "./remediation-store";
import { diffFindingsByKey } from "./finding-diff";
import { getPreviousCompletedScan } from "./previous-scan";
import { extractCheckId } from "./check-id";
import { getSettings } from "@/lib/config/runtime-config";
import { logError } from "@/lib/logging/log";
import { runWithScanId } from "@/lib/database/request-context";
import {
  getProtocolFromUrl,
  getProtocolFindings,
  mongoServiceFinding,
  sshServiceFinding,
} from "./protocols";
import { runWebSocketChecks } from "./protocols/websocket";
import { runFtpChecks } from "./protocols/ftp";
import {
  grabBanner,
  grabCapabilityBanner,
  probeMongoUnauthenticated,
} from "./protocols/banner";
import {
  buildMongoAuthFindings,
  buildVersionDisclosureFinding,
  buildStartTlsFindings,
  buildSshFindings,
} from "./protocol-findings";
import { safeFetch } from "./safe-fetch";
import { safeReadBody } from "./read-bounded-body";
import { redactSensitiveResponseHeaders } from "./response-headers";
import { checkSourceMapSourcesExposed } from "./checks/content";
import {
  findScriptSecrets,
  readsScriptFiles,
  withoutKnownIds,
} from "./script-secrets";
import { getCheckDef, buildVulnerabilityFromEvidence } from "./registry";
import { enrichFindingsWithExploitIntel } from "./cve-enrichment";
import { versionCheckFindings } from "@/lib/check-research/scan-pass";
import {
  applyAdaptiveConfidence,
  withCurrentEvidence,
} from "./adaptive-confidence";
import {
  overriddenCheckIds,
  snapshotCheckOverrides,
  type CheckOverrideSnapshot,
} from "./check-overrides";
import { attachCvssScores } from "./cvss";
import { finishApiQuality, startApiQuality } from "./api-quality";
import { notifyScanComplete } from "@/lib/webhooks/scan-notifications";
import {
  captureAndStoreScreenshot,
  shouldCaptureScreenshot,
  type ScanScreenshotRef,
} from "./page-screenshot";
import {
  scanPorts,
  buildRiskyPortFindings,
  type PortScanResult,
} from "./port-scan";
import {
  analyzeSoftwareInventory,
  fingerprintSoftware,
  type SoftwareInventoryResult,
} from "./software-inventory";

export const SUPPORTED_PROTOCOLS = [
  "http:",
  "https:",
  "ws:",
  "wss:",
  "ftp:",
  "ftps:",
  "ssh:",
  "sftp:",
  "smtp:",
  "smtps:",
  "imap:",
  "imaps:",
  "pop3:",
  "pop3s:",
  "mongodb:",
];

/**
 * The address a scan is stored and fetched under: the parsed, canonical href
 * (canonicalScanUrl), never the string as typed. The raw input used to be
 * stored whenever it parsed, so whatever text a URL could carry rode into
 * every surface that reads scan_history.url, the AI summary prompt included,
 * and "Example.com" and "example.com/" were two baselines for one site. A
 * string the parser refuses comes back as it was, so the route's validation
 * still sees what was sent and rejects it.
 */
export function normalizeUrl(input: string): string {
  const trimmed = input.trim();
  if (!trimmed) return trimmed;
  // The same rule the routes store scan_history.url under, which also gives a
  // bare host its https:// and keeps a scheme with digits in it (pop3://).
  // This used to be a third copy of it with the scheme test pasted in.
  //
  // That rule refuses a tab or a newline, which the routes answer with a 400
  // before they get here. The callers that do not (a stored schedule, a bulk
  // entry) still must not store one, so input the rule refuses is read the
  // way the parser fetches it (it drops both) and given the same rule again.
  return (
    canonicalScanUrl(trimmed) ??
    canonicalScanUrl(
      parsedFormOf(HAS_SCHEME.test(trimmed) ? trimmed : `https://${trimmed}`),
    ) ??
    trimmed
  );
}

export function isRawIpv4(input: string): boolean {
  return /^(?:(?:25[0-5]|2[0-4]\d|[01]?\d?\d)\.){3}(?:25[0-5]|2[0-4]\d|[01]?\d?\d)(?::\d+)?(?:\/.*)?$/.test(
    input.trim(),
  );
}

export function isValidUrl(input: string): boolean {
  try {
    const url = new URL(input);
    return SUPPORTED_PROTOCOLS.includes(url.protocol);
  } catch {
    return false;
  }
}

export type ProtocolType =
  | "http"
  | "websocket"
  | "ftp"
  | "ssh"
  | "smtp"
  | "imap"
  | "pop3"
  | "mongodb"
  | "other";

export function getProtocolType(url: string): ProtocolType {
  const protocol = getProtocolFromUrl(url);
  if (protocol === "ws" || protocol === "wss") return "websocket";
  if (protocol === "ftp" || protocol === "ftps") return "ftp";
  if (protocol === "ssh" || protocol === "sftp") return "ssh";
  if (protocol === "smtp" || protocol === "smtps") return "smtp";
  if (protocol === "imap" || protocol === "imaps") return "imap";
  if (protocol === "pop3" || protocol === "pop3s") return "pop3";
  if (protocol === "mongodb") return "mongodb";
  if (protocol === "https" || protocol === "http") return "http";
  return "other";
}

export interface ExecuteScanParams {
  scanId: number;
  url: string;
  normalizedUrl: string;
  protocolType: ProtocolType;
  isRawIpTarget: boolean;
  selectedScanners: string[] | null;
  authedUserId: number;
  categoriesTotal: number;
  /**
   * Skip the routine "scan complete" email even though the critical/high
   * findings alert still fires normally. Set by the scheduled-scans worker
   * (lib/scanner/scheduled-scans-worker.ts): a manual scan is a one-off
   * action a user just took and expects confirmation of, but an hourly or
   * 6-hourly *automatic* schedule sending the same "nothing changed" email
   * every run would spam the inbox for no signal. The critical/high alert
   * (already gated by the user's own email_regression_alert preference)
   * is the "only notify me when something's actually wrong" path this
   * flag preserves -- see the notification-noise reasoning in that
   * module's docstring. Defaults to false so every existing caller
   * (app/api/v3/scan/route.ts) keeps its current behavior unchanged.
   */
  silenceRoutineEmail?: boolean;
  /**
   * Opt-in: capture one above-the-fold screenshot of the scanned page
   * through BrowserBase (lib/scanner/page-screenshot.ts). Off by default --
   * a screenshot spins up a real, metered headless-browser session, so it
   * only runs when the user turned it on in the scan form. Best-effort and
   * bounded: a failed or skipped capture (BrowserBase not configured, meter
   * exhausted, timeout) never slows or fails the scan, it just means the
   * result carries no screenshot reference.
   */
  captureScreenshot?: boolean;
  /**
   * Opt-in: sweep a curated set of common service ports on the target host
   * (lib/scanner/port-scan.ts). Off by default. Port-scanning from a shared
   * server is abuse, so the scan routes only ever set this true after the
   * caller has proven verified domain ownership -- the SAME gate active
   * probing uses. Best-effort and bounded (capped concurrency, short per-port
   * timeout, overall wall-clock deadline) and runs concurrently with the rest
   * of the scan, so it never fails or unduly slows it; scanPorts also refuses
   * any private/internal resolved address as defence in depth.
   */
  portScan?: boolean;
  /**
   * "web", "api" or "scheduled": how the scan was started. The row already
   * says so; this only puts it on the log line when the scan fails, so an
   * operator reading the error log does not have to open the row to learn
   * whether a customer's key or the schedule worker produced it.
   */
  source?: string;
  /**
   * The type the person said the target is (v4 `targetType`). It decides the
   * profile instead of the classifier, whose answer is kept beside it.
   */
  targetType?: TargetType;
  /**
   * The server proof the route (or the scheduled worker, fresh for each run)
   * obtained before asking for active probes. The probes connect to its
   * address and nowhere else, and do not run at all without it.
   */
  provenTarget?: ProvenTarget;
}

/**
 * Run the actual scan and persist every stage of it to `scan_history`.
 *
 * Called fire-and-forget from POST /api/v3/scan, detached from that
 * request's lifecycle: safe specifically because VulnRadar runs as one
 * persistent Node process (not serverless functions), so there is no risk
 * of this being killed once the HTTP response has been sent, the way there
 * would be on Vercel-style deployments.
 */
export function executeScan(params: ExecuteScanParams): Promise<void> {
  // The whole job runs inside the scan's own context, so every console.error a
  // check, a safeFetch or an async branch raises on its way is attributed to
  // this scan in system_error_logs without any of them being handed the id.
  // The scheduled-scan worker has no request to inherit one from, which is
  // what made its failures unfindable.
  return runWithScanId(params.scanId, () => runScan(params));
}

/**
 * Whether markScanRunning flipped the row from pending to running. It is
 * becoming a boolean (scan-jobs-lifecycle); until then it resolves to nothing,
 * which counts as claimed, exactly what the scan did before. Only an explicit
 * false stops it.
 */
function rowWasClaimed(result: boolean | void): boolean {
  return result !== false;
}

/**
 * The owner's view of what changed since their previous completed scan of the
 * same site, stored on the scan so the result can say "new since last scan"
 * without diffing on every render. The same previous scan the regression
 * alert diffs against (lib/scanner/previous-scan.ts), by finding id, with the
 * previous scan's ids read in today's form. Null for a first scan, and on any
 * failure: a missing line is fine, a failed scan is not. The previous scan's
 * findings come back beside the diff (they are not stored with it) for the
 * grade comparison below.
 */
async function diffAgainstPreviousScan(
  userId: number,
  url: string,
  scanId: number,
  findings: Vulnerability[],
  checkOverrides: CheckOverrideSnapshot,
  profile: ScanProfile,
): Promise<{
  diff: {
    previousScanId: number;
    previousScannedAt?: string;
    newIds: string[];
    fixedIds: string[];
  };
  previousFindings: Vulnerability[];
} | null> {
  try {
    const previous = await getPreviousCompletedScan(userId, url, scanId);
    if (!previous || typeof previous.id !== "number") return null;
    const { added, removed } = diffFindingsByKey(
      previous.findings,
      findings,
      (f) => String(f.id),
    );
    // A check hidden or shown by an admin override on either scan came or went
    // because of the override, not because the site changed.
    const overridden = overriddenCheckIds(
      checkOverrides,
      previous.checkOverrides,
    );
    // A finding this scan's target type set aside was not fixed either, and
    // one the previous scan's type set aside is not new.
    const changed = (f: Vulnerability) =>
      !overridden.has(extractCheckId(f.id)) &&
      !profile.notApplicableIds.has(extractCheckId(f.id)) &&
      !previous.notApplicableIds.has(f.id);
    return {
      diff: {
        previousScanId: previous.id,
        ...(previous.scannedAt
          ? { previousScannedAt: previous.scannedAt }
          : {}),
        newIds: added.filter(changed).map((f) => f.id),
        fixedIds: removed.filter(changed).map((f) => f.id),
      },
      previousFindings: previous.findings,
    };
  } catch (err) {
    logError("scan", "could not diff against the previous scan", err, {
      scanId,
      userId,
    });
    return null;
  }
}

/**
 * The letter grade of the previous scan, for "Grade C to B since 12 Nov",
 * when that scan graded the same thing this one did: complete (nothing listed
 * as not checked), not a crawl, and the same number of planned categories,
 * which is how a scan of a few chosen categories shows on its row. Absent
 * otherwise, and on any failure.
 *
 * Graded again from its findings with the current curve, today's evidence
 * numbers for findings stored before they carried their reasons, and today's
 * false-positive marks rather than read from its stored siteGrade, which an
 * older curve may have written: the line describes a change in the site,
 * never a change in how sites are graded. The previous findings go through
 * this scan's profile first, so a header that is not applicable to an API
 * today is not counted against the API's previous grade either.
 */
async function previousCompleteGrade(
  previousScanId: number,
  previousFindings: Vulnerability[],
  suppressedIds: ReadonlySet<string>,
  categoriesTotal: number,
  profile: ScanProfile,
): Promise<SiteGrade | undefined> {
  try {
    const { rows } = await pool.query<{
      result_meta: Record<string, unknown> | null;
      categories_total: number | null;
    }>("SELECT result_meta, categories_total FROM scan_history WHERE id = $1", [
      previousScanId,
    ]);
    const meta = rows[0]?.result_meta;
    if (
      !meta ||
      rows[0].categories_total !== categoriesTotal ||
      meta.crawl ||
      resultMetaIsIncomplete(meta)
    ) {
      return undefined;
    }
    return (
      scoreFindings(
        splitNotApplicable(previousFindings, profile).findings.map(
          withCurrentEvidence,
        ),
        suppressedIds,
        scoreOptionsOf(meta),
      ).siteGrade ?? undefined
    );
  } catch (err) {
    logError("scan", "could not read the previous scan's grade", err, {
      previousScanId,
    });
    return undefined;
  }
}

async function runScan(params: ExecuteScanParams): Promise<void> {
  const {
    scanId,
    normalizedUrl,
    protocolType,
    isRawIpTarget,
    selectedScanners,
    authedUserId,
    categoriesTotal,
    silenceRoutineEmail = false,
    captureScreenshot = false,
    portScan = false,
    source,
    targetType,
    provenTarget,
  } = params;

  const startTime = Date.now();
  const {
    SCAN_TIMEOUT_SECONDS: scanTimeoutSeconds,
    SCANNER_MAX_RESPONSE_BODY_BYTES: MAX_BODY_SIZE,
    SCANNER_ASYNC_BRANCH_TIMEOUT_MS: asyncBranchTimeoutMs,
    SCAN_ASYNC_CHECKS_TIMEOUT_MS: asyncChecksTimeoutMs,
    // The page fetch's own deadline. It was a literal 15000 at both fetch
    // sites below, which silently overrode safeFetch's configurable default,
    // so SCAN_FETCH_TIMEOUT_MS moved the demo and authenticated routes and did
    // nothing at all on the path that runs almost every scan: an admin raising
    // it for a slow target watched the setting take no effect.
    SCAN_FETCH_TIMEOUT_MS: fetchTimeoutMs,
  } = await getSettings([
    "SCAN_TIMEOUT_SECONDS",
    "SCANNER_MAX_RESPONSE_BODY_BYTES",
    "SCANNER_ASYNC_BRANCH_TIMEOUT_MS",
    "SCAN_ASYNC_CHECKS_TIMEOUT_MS",
    "SCAN_FETCH_TIMEOUT_MS",
  ] as const);
  const timeoutReason = `Scan exceeded the ${scanTimeoutSeconds}s time limit.`;
  // Set by the watchdog the instant it fires, before its write. The catch
  // below needs to know a cancellation came from the watchdog, because it
  // arrives looking exactly like a user's cancel (the watchdog calls
  // requestCancel) and the two must not be recorded as each other.
  let timedOut = false;
  const watchdog = startWatchdog(
    scanId,
    scanTimeoutSeconds * 1000,
    timeoutReason,
    () => {
      timedOut = true;
    },
  );
  const {
    onProgress,
    setTotal,
    flush: flushProgress,
  } = createProgressTracker(scanId);
  setTotal(categoriesTotal);
  const cancelSignal = getCancelSignal(scanId);

  try {
    // A row that is no longer pending (cancelled while it queued, or already
    // closed by the sweep) must not be scanned. The in-memory cancel flag
    // used to be the only thing that stopped it, and that expires, so a bulk
    // row cancelled early in a long batch still sent the target the
    // scanner's whole request set once its turn came.
    if (!rowWasClaimed(await markScanRunning(scanId))) return;

    // Opt-in page screenshot: kicked off here so the (expensive, metered)
    // BrowserBase capture runs concurrently with the rest of the scan, then
    // awaited (bounded) just before result_meta is assembled. Best-effort
    // and self-gated inside captureAndStoreScreenshot (config, plan/meter,
    // concurrency, timeout), so it can never fail or stall the scan. Only
    // for real HTTP web hosts -- a raw IP or non-HTTP protocol has no page
    // to render. Uses cancelSignal so a cancelled scan abandons the capture.
    const screenshotPromise: Promise<ScanScreenshotRef | null> =
      shouldCaptureScreenshot({
        optedIn: captureScreenshot,
        protocolType,
        isRawIpTarget,
      })
        ? captureAndStoreScreenshot(scanId, normalizedUrl, {
            userId: authedUserId,
            signal: cancelSignal,
          })
        : Promise.resolve(null);
    screenshotPromise.catch(() => {});

    // Opt-in curated port/service sweep, kicked off here so it runs
    // concurrently with the rest of the scan, then awaited (bounded) before
    // findings are assembled. Only reaches here after the route enforced
    // verified domain ownership; scanPorts is best-effort, never throws, and
    // refuses any target that resolves to a private/internal address (see
    // lib/scanner/port-scan.ts). Uses cancelSignal so a cancelled scan
    // abandons the sweep. Passing the account makes scanPorts prove the server
    // itself serves the account's verification token before it connects
    // (target-proof.ts): owning the zone's DNS is not owning every server a
    // name points at.
    let portScanHost: string | null = null;
    try {
      portScanHost = new URL(normalizedUrl).hostname;
    } catch {
      /* malformed URL: no host to sweep */
    }
    const portScanPromise: Promise<PortScanResult | null> =
      portScan && portScanHost
        ? scanPorts(portScanHost, cancelSignal, { userId: authedUserId })
        : Promise.resolve(null);
    portScanPromise.catch(() => {});

    let response: Response | null = null;
    let responseBody = "";
    let headers = new Headers();
    let protocolSpecificFindings: Vulnerability[] = [];
    // Set below, only when safeFetch actually followed a same-host redirect
    // away from normalizedUrl (e.g. https://host/ -> https://host/landing).
    // Recorded in result_meta.redirect, NOT in scan_history.url: the row keeps
    // the URL the scan was requested with, because that is what the next scan
    // of this target is looked up by. Finding ids and DNS/email checks keep
    // using normalizedUrl; the sync checks judge finalScanUrl, since the
    // headers and body they read came from it (see checkPasses in engine.ts).
    let finalScanUrl: string | undefined;
    // Set when the page fetch failed for a reason that says something about
    // the target rather than about the scanner. The scan carries on without
    // a page; see the catch below.
    let pageUnreachable: PageUnreachable | null = null;
    // What the target classifier is told about that failure. A server that
    // answered with something unparseable is not "no web server", so it must
    // never make a host with MX records mail-only.
    let classifierFailure: { code: string } | null = null;

    // Get protocol-specific findings first (only meaningful when URL scheme
    // is non-HTTP). For plain https/http inputs, this is a no-op.
    protocolSpecificFindings = getProtocolFindings(normalizedUrl);

    // Handle different protocol types
    if (protocolType === "websocket") {
      // For WebSocket URLs, convert to HTTP(S) for initial check
      try {
        // Parse WebSocket URL
        const wsUrl = new URL(normalizedUrl);
        if (wsUrl.protocol !== "ws:" && wsUrl.protocol !== "wss:") {
          throw new Error("Invalid WebSocket protocol");
        }

        // Construct HTTP(S) URL from components (not string replacement)
        const protocol = wsUrl.protocol === "wss:" ? "https:" : "http:";
        const safeUrl = new URL(
          `${protocol}//${wsUrl.host}${wsUrl.pathname}${wsUrl.search}`,
        );

        // Validate the constructed URL
        if (safeUrl.protocol !== "http:" && safeUrl.protocol !== "https:") {
          throw new Error("Invalid protocol");
        }

        // Use safeFetch which validates the URL internally to prevent SSRF
        response = await safeFetch(safeUrl.href, {
          method: "GET",
          headers: { "User-Agent": SCANNER_UA },
          redirect: "follow",
          signal: AbortSignal.timeout(fetchTimeoutMs),
        });
        responseBody = await safeReadBody(response, MAX_BODY_SIZE);
        headers = response.headers;
      } catch {
        // WebSocket endpoint may not respond to HTTP - that's ok
      }

      // Add WebSocket-specific security checks
      protocolSpecificFindings.push(
        ...runWebSocketChecks(normalizedUrl, headers),
      );
    } else if (protocolType === "ftp") {
      // FTP protocol checks - limited to protocol-level security
      protocolSpecificFindings.push(...runFtpChecks(normalizedUrl));
    } else if (
      protocolType === "ssh" ||
      protocolType === "smtp" ||
      protocolType === "imap" ||
      protocolType === "pop3" ||
      protocolType === "mongodb"
    ) {
      // Banner-grab protocols — open a TCP socket, read the greeting,
      // and feed it into the protocol-specific findings already produced
      // by getProtocolFindings(). SMTP/IMAP/POP3 use the multi-line
      // capability grab so STARTTLS can be detected; MongoDB uses the
      // wire-protocol auth probe instead of a plaintext banner read since
      // its "banner" is binary BSON, not text.
      try {
        const parsed = new URL(normalizedUrl);
        const port = parsed.port
          ? parseInt(parsed.port, 10)
          : protocolType === "ssh"
            ? 22
            : protocolType === "smtp"
              ? 587
              : protocolType === "imap"
                ? 143
                : protocolType === "pop3"
                  ? 110
                  : 27017;

        if (protocolType === "mongodb") {
          const mongoResult = await probeMongoUnauthenticated(
            parsed.hostname,
            port,
          );
          if (mongoResult) {
            protocolSpecificFindings.push(mongoServiceFinding(normalizedUrl));
            protocolSpecificFindings.push(
              ...buildMongoAuthFindings(
                mongoResult,
                normalizedUrl,
                parsed.hostname,
              ),
            );
          }
        } else if (
          protocolType === "smtp" ||
          protocolType === "imap" ||
          protocolType === "pop3"
        ) {
          const banner = await grabCapabilityBanner(
            protocolType,
            parsed.hostname,
            port,
          );
          if (banner) {
            const versionFinding = buildVersionDisclosureFinding(
              `banner-version-${protocolType}`,
              `${protocolType.toUpperCase()} service discloses version`,
              banner,
              normalizedUrl,
            );
            if (versionFinding) protocolSpecificFindings.push(versionFinding);
            protocolSpecificFindings.push(
              ...buildStartTlsFindings(
                protocolType,
                banner,
                normalizedUrl,
                parsed.hostname,
              ),
            );
          }
        } else {
          // ssh
          const banner = await grabBanner(protocolType, parsed.hostname, port);
          if (banner) {
            protocolSpecificFindings.push(sshServiceFinding(normalizedUrl));
            const versionFinding = buildVersionDisclosureFinding(
              `banner-version-${protocolType}`,
              `${protocolType.toUpperCase()} service discloses version`,
              banner,
              normalizedUrl,
            );
            if (versionFinding) protocolSpecificFindings.push(versionFinding);
            protocolSpecificFindings.push(
              ...buildSshFindings(banner, normalizedUrl, parsed.hostname),
            );
          }
        }
      } catch {
        // Banner grab failed: nothing is reported about a service that did
        // not answer. getProtocolFindings no longer claims one from the URL.
      }
    } else {
      // Raw IP targets: skip HTTP fetch (no hostname context for headers /
      // cookies / content). Probes run via the hostname extraction below;
      // DNS + email checks still run through runAsyncChecks via the IP.
      if (isRawIpTarget) {
        // Mark the scan as probe-only by leaving response/headers empty.
      } else {
        // Standard HTTP/HTTPS fetch
        try {
          // Validate URL before fetch to prevent SSRF
          const urlObj = new URL(normalizedUrl);
          if (urlObj.protocol !== "http:" && urlObj.protocol !== "https:") {
            throw new Error("Invalid protocol");
          }

          // Use safeFetch which validates the URL internally to prevent SSRF
          response = await safeFetch(urlObj.href, {
            method: "GET",
            headers: { "User-Agent": SCANNER_UA },
            redirect: "follow",
            signal: requestSignal(fetchTimeoutMs, cancelSignal),
          });
          responseBody = await safeReadBody(response, MAX_BODY_SIZE);

          headers = response.headers;

          // safeFetch already restricts any redirect it follows to the same
          // (registered) host -- see its own comment -- so this is never a
          // different site, only a different path/query on the one we were
          // asked to scan.
          if (response.url && response.url !== urlObj.href) {
            finalScanUrl = response.url;
          }
        } catch (fetchError) {
          // A cancel (or the watchdog) aborts the fetch like any other abort;
          // it must not be read as the target timing out and carried on from.
          if (cancelSignal.aborted || isCancelled(scanId)) {
            throw new ScanCancelledError();
          }
          const message =
            fetchError instanceof Error ? fetchError.message : "Unknown error";
          const failure = classifyTargetFailure(fetchError);
          if (!failure) {
            // Not recognisably the target's doing, so it is treated as the
            // engine failing: louder, and logged with its stack.
            throw new Error(
              `Could not reach the target URL: ${message}. The site may be down, blocking automated requests, or not publicly accessible.`,
            );
          }
          if (failure.code === "blocked") {
            // The SSRF guard refused the address, and every network check
            // after this one would be refused by the same guard. Nothing is
            // left to run, so this is the one target problem that ends the
            // scan.
            throw new ScanTargetError(
              `Could not reach the target URL: ${message}`,
              failure.kind,
            );
          }
          // The target answered badly or not at all, but the checks that never
          // read the page (DNS, the TLS handshake, reputation) still describe
          // the real site, and a certificate the scanner rejects is exactly
          // what the TLS check exists to report. Failing the whole scan hid
          // it. Handled the way a bot challenge is: no page, the network half
          // of the checks, and the scan says plainly the page was not checked.
          // Nothing to reset: safeFetch threw before `response` was assigned,
          // and safeReadBody keeps what it read rather than throwing.
          pageUnreachable = pageUnreachableFrom(failure);
          classifierFailure = failure.answered
            ? { code: "unreadable_response" }
            : pageUnreachable;
        }
      }
    }

    // Capture response headers as a plain object for evidence.
    // scanner: redact Set-Cookie / Cookie / Authorization etc. before
    // persisting.
    const capturedHeaders: Record<string, string> = {};
    headers.forEach((value, key) => {
      capturedHeaders[key] = value;
    });
    const redactedHeaders = redactSensitiveResponseHeaders(capturedHeaders);

    // The site refused the scanner its page: a bot challenge, a load
    // balancer's 403, a proof-of-work 503, or a redirect safeFetch would not
    // follow (lib/scanner/response-classifier.ts). Nothing that reads that
    // response says anything about the site, and grading it reported a WAF's
    // missing headers as the site's own, so the page checks are skipped the
    // same way a raw IP skips them and the scan names the page as not
    // checked. DNS, TLS and reputation still run, and still describe the real
    // site. A WebSocket target keeps the narrower bot-challenge test: its
    // endpoint answering a plain GET with a refusal is the endpoint, not a
    // gate in front of it.
    const pageBlocked =
      response && !isRawIpTarget
        ? protocolType === "http"
          ? detectUnusablePage(response.status, headers, responseBody)
          : detectBotChallenge(response.status, headers, responseBody)
        : null;
    const noPage =
      isRawIpTarget || pageBlocked !== null || pageUnreachable !== null;
    const asyncScope = pageBlocked || pageUnreachable ? "network" : "all";

    // What was scanned (lib/scanner/target-type.ts), read from the response
    // already in hand, before anything is dispatched: a JSON API with a high
    // confidence skips the categories that read HTML and scripts. Only an
    // HTTP host is classified; a raw IP or another protocol has no page to
    // read and keeps no type.
    const classified =
      protocolType === "http" && !isRawIpTarget
        ? detectedTarget(
            classifyTarget({
              url: normalizedUrl,
              response: response
                ? { status: response.status, headers, body: responseBody }
                : null,
              redirect: finalScanUrl
                ? classifyRedirect(normalizedUrl, finalScanUrl)
                : null,
              pageUnreachable: classifierFailure,
            }),
          )
        : null;
    let detected = targetType
      ? chosenTarget(
          targetType,
          classified
            ? {
                type: classified.target.type,
                confidence: classified.target.confidence,
              }
            : undefined,
        )
      : classified;
    const scanners = effectiveScanners(
      selectedScanners,
      detected?.profile ?? FULL_PROFILE,
    );
    // What the profile left out of the plan, kept with the result: a later
    // type change can only bring back what ran, and the type alone does not
    // say what that was once it has been changed or reclassified.
    const skippedCategories =
      scanners !== selectedScanners
        ? (detected?.profile ?? FULL_PROFILE).skipCategories
        : [];
    // The row's categories_total follows, so the next scan of the same API
    // compares its grade with this one on the same footing.
    let plannedTotal = categoriesTotal;
    if (scanners !== selectedScanners) {
      plannedTotal =
        getPlannedSyncCategories(scanners as Category[]).length +
        getPlannedAsyncBranches(normalizedUrl, scanners).length;
      setTotal(plannedTotal);
    }

    // Automatic subdomain discovery: kicked off here so it runs concurrently
    // with the rest of the scan. It resolves as soon as the per-domain cache
    // lookup settles and never waits for a fresh sweep (see
    // subdomain-auto.ts's DEFAULT_AUTO_TIMEOUT_MS), so it cannot fail, stall,
    // or add wall clock to the scan. Only for real web hosts -- raw IPs and
    // non-HTTP protocols have no registrable domain to enumerate. Reuses the
    // manual flow's per-domain cache, so a repeat scan of the same domain is
    // an instant cache hit that does render the panel.
    const autoSubdomainsPromise =
      protocolType === "http" && !isRawIpTarget
        ? autoDiscoverSubdomains(normalizedUrl, { signal: cancelSignal })
        : Promise.resolve(undefined);
    autoSubdomainsPromise.catch(() => {});

    // The one request the scam check adds to a scan: when the domain was
    // registered. Never rejects, and answers within its own few seconds.
    const domainAgePromise =
      protocolType === "http" && !isRawIpTarget
        ? domainAge(new URL(normalizedUrl).hostname)
        : null;

    // Start async checks immediately (DNS, TLS, live-fetch) while running sync
    // checks. Each branch already races its own ceiling, so the phase's outer
    // ceiling is a safety net; when it does fire, incomplete[] below lists
    // every planned branch as not completed rather than silently returning no
    // findings. lib/scanner/async-phase.ts owns the race, the clamp to the
    // branch ceiling and the cleanup of whichever side lost.
    const asyncPhase = startAsyncPhase({
      url: normalizedUrl,
      scanners,
      scope: asyncScope,
      onProgress,
      parentSignal: cancelSignal,
      checksTimeoutMs: asyncChecksTimeoutMs,
      branchTimeoutMs: asyncBranchTimeoutMs,
      provenTarget,
    });

    // Run synchronous body/header checks and the parsed-page checks through
    // the shared engine, which builds the page context once, applies
    // deduplication, and reports how many checks actually ran. Raw IP
    // targets get no sync checks: those are HTTP-context-only.
    // Capped at the SAME resolved setting the body was READ with, rather
    // than at a second hardcoded literal. This used to re-cap at 1,000,000
    // bytes: both settings ship a 1 MiB default and both describe themselves
    // as "bytes read from the response body BEFORE body-based checks run",
    // so the literal was a redundant second ceiling sitting 48 KB under the
    // shipped default and ignoring the setting outright. Raising the setting
    // to 5 MB read 5 MB off the wire and threw 4 MB away before any check
    // saw it.
    const bodyForChecks =
      responseBody.length > MAX_BODY_SIZE
        ? responseBody.slice(0, MAX_BODY_SIZE)
        : responseBody;

    // The API quality report (lib/scanner/api-quality): on an API target its
    // requests run beside the checks, inside the same branch ceiling, and the
    // report is built from the findings below. Fail-open; never rejects.
    // A page the site never served, or a bot challenge, has nothing to report
    // on. A 401 or 403 does: the page gate keeps page checks off it, but it is
    // how an API that wants a credential answers, and the authentication item
    // grades exactly that.
    const apiQualityReads =
      response !== null &&
      !isRawIpTarget &&
      pageUnreachable === null &&
      (pageBlocked === null ||
        isCredentialRefusal(response.status, headers, responseBody));
    const apiQualityPromise = startApiQuality({
      target: apiQualityReads ? detected?.target : null,
      url: normalizedUrl,
      main: response
        ? {
            url: response.url || normalizedUrl,
            status: response.status,
            headers,
            body: bodyForChecks,
          }
        : null,
      scanners: selectedScanners,
      tier: "quick",
      signal: cancelSignal,
      timeoutMs: asyncBranchTimeoutMs,
      provenTarget,
    });

    // General software inventory + version-to-CVE correlation, built from the
    // response the scan already has (headers + body) -- no extra fetch. Kicked
    // off here so the (bounded, capped) external CVE lookups run concurrently
    // with the sync/async checks, then awaited before findings are assembled.
    // Best-effort and non-throwing (see lib/scanner/software-inventory.ts): a
    // network hiccup or a self-hosted instance with no outbound internet just
    // means no inventory panel and no software CVE findings. Raw-IP targets
    // skip the HTTP fetch, so there is nothing to fingerprint for them.
    //
    // The fingerprint is pure and local, so it is taken here and kept: the
    // version checks read it whatever the correlation does, including losing
    // the race below to a slow NVD.
    const fingerprintItems = noPage
      ? []
      : fingerprintSoftware(headers, bodyForChecks, normalizedUrl);
    const softwareInventoryPromise: Promise<SoftwareInventoryResult | null> =
      noPage
        ? Promise.resolve(null)
        : analyzeSoftwareInventory(
            normalizedUrl,
            fingerprintItems,
            cancelSignal,
          );
    softwareInventoryPromise.catch(() => {});

    // Which response the page checks were graded on, so checks about an HTML
    // document skip a JSON answer (lib/scanner/response-scope.ts).
    const pageInfo =
      response && !noPage && protocolType === "http"
        ? describeResponse(response.status, headers, bodyForChecks)
        : undefined;

    const syncResult = noPage
      ? pageBlocked && response
        ? refusedPageChecks(
            response.status,
            normalizedUrl,
            headers,
            scanners as Category[] | null,
            finalScanUrl,
          )
        : noPageChecks()
      : // Yielding variant: this is ~63ms of uninterrupted synchronous work
        // on a 50KB body and ~1.2s at the 1MB cap applied just above, all of
        // it blocking every other scan and status poll sharing this process.
        // Releasing the event loop between categories costs ~19 macrotask
        // hops. ref: AUDIT-011#scan-06
        await runSyncChecksYielding(
          normalizedUrl,
          headers,
          bodyForChecks,
          scanners as Category[] | null,
          onProgress,
          finalScanUrl,
          pageInfo,
        );

    // Real detection for sourcemap-sourcescontent-exposed (content.ts's
    // synchronous detector map only carries a permanent-null stub for this
    // id -- see that stub's own comment). checkSourceMapSourcesExposed is a
    // follow-up fetch of the .map file the page already referenced, so it
    // has to run against the already-fetched body, unlike async-checks.ts's
    // independent DNS/TLS/live-fetch branches -- fired here, in parallel
    // with runSyncChecks/asyncPromise, rather than blocking on either.
    // Its internal 6s AbortSignal bounds the fetch and its bounded reader
    // bounds the body, and it never rejects (catches every failure and
    // resolves null). The comment here used to claim the AbortSignal alone
    // made an unraced await safe; that was true for the headers and false for
    // the body, so a .map endpoint that answered and then trickled held the
    // whole scan open until the 300s watchdog. Both halves are now really
    // bounded (see checkSourceMapSourcesExposed), and the race below is the
    // outer guarantee that a future regression inside it cannot again put an
    // unbounded await on the scan's critical path. ref: AUDIT-012#perf-02
    const sourceMapPromise = noPage
      ? Promise.resolve(null)
      : // The fetched URL, because a relative sourceMappingURL resolves
        // against the page that referenced it, not the one requested.
        checkSourceMapSourcesExposed(
          finalScanUrl ?? normalizedUrl,
          headers,
          bodyForChecks,
        );
    sourceMapPromise.catch(() => {});

    // Keys in the site's own script files. Never rejects, bounded inside.
    let scriptsCutOff = false;
    const scriptSecretsPromise = readsScriptFiles(scanners, pageInfo)
      ? findScriptSecrets(
          normalizedUrl,
          finalScanUrl ?? normalizedUrl,
          bodyForChecks,
          { signal: cancelSignal, onCutOff: () => (scriptsCutOff = true) },
        )
      : Promise.resolve([]);

    // Await async checks (already running in parallel with sync). Only a
    // cancel rejects, and the job's catch below turns that into a cancelled
    // scan.
    const asyncResult = await asyncPhase;

    let sourceMapFinding: Vulnerability | null = null;
    let sourceMapTimeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      const evidence = await Promise.race<string | null>([
        sourceMapPromise,
        new Promise<null>((resolve) => {
          sourceMapTimeoutHandle = setTimeout(() => resolve(null), 15000);
        }),
      ]);
      const def = evidence
        ? getCheckDef("sourcemap-sourcescontent-exposed")
        : null;
      if (evidence && def) {
        sourceMapFinding = buildVulnerabilityFromEvidence(
          def,
          normalizedUrl,
          evidence,
        );
      }
    } catch {
      /* non-fatal -- same fail-open posture as every other check here */
    } finally {
      // Same reason the async race clears its handle: a pending timer that
      // fires after the race settled leaks the closure for no purpose.
      if (sourceMapTimeoutHandle) clearTimeout(sourceMapTimeoutHandle);
    }

    // Curated port sweep result, captured concurrently above. scanPorts never
    // rejects, so this await just settles the bounded sweep. null when the
    // caller did not opt in, the target was unsafe/unresolvable, or the sweep
    // was cancelled. Its open ports become both the structured result_meta
    // panel (below) and a small number of findings for notably risky ports.
    let portScanResult: PortScanResult | null = null;
    try {
      portScanResult = await portScanPromise;
    } catch {
      /* never: scanPorts swallows its own errors */
    }
    const riskyPortFindings =
      portScanResult && portScanHost
        ? buildRiskyPortFindings(
            portScanHost,
            normalizedUrl,
            portScanResult.open,
          )
        : [];

    // Software inventory result, correlated concurrently above. Never rejects
    // (analyzeSoftwareInventory swallows its own errors and resolves null), so
    // this await just settles the bounded correlation. Its aggregated
    // per-software CVE findings join the finding set BEFORE the exploit-intel
    // pass below, so they pick up CISA KEV / FIRST.org EPSS from their own
    // CVE-naming text for free; its full structured inventory goes to
    // result_meta.
    //
    // Raced against the same ceiling every async branch already uses. It is
    // the only piece of the scan that reaches a third party (NVD/OSV) without
    // being inside boundedBranch or the 15s async race, so before this its
    // only bound was the 300s watchdog: a slow or rate-limiting NVD could
    // keep a finished scan on the loading page for minutes. Losing the race
    // costs the inventory panel, never the scan. ref: AUDIT-012#perf-01
    let softwareInventory: SoftwareInventoryResult | null = null;
    let inventoryTimeoutHandle: ReturnType<typeof setTimeout> | undefined;
    try {
      softwareInventory = await Promise.race<SoftwareInventoryResult | null>([
        softwareInventoryPromise,
        new Promise<null>((resolve) => {
          inventoryTimeoutHandle = setTimeout(
            () => resolve(null),
            asyncBranchTimeoutMs,
          );
        }),
      ]);
    } catch {
      /* never: analyzeSoftwareInventory swallows its own errors */
    } finally {
      if (inventoryTimeoutHandle) clearTimeout(inventoryTimeoutHandle);
    }

    let findings = dedupeScanFindings([
      ...protocolSpecificFindings,
      ...syncResult.findings,
      ...asyncResult.findings,
      ...(sourceMapFinding ? [sourceMapFinding] : []),
      ...withoutKnownIds(await scriptSecretsPromise, syncResult.findings),
      ...riskyPortFindings,
      ...(softwareInventory?.findings ?? []),
    ]);

    // Version checks, built in and this server's own, over the inventory just
    // settled: after its findings so a CVE they name is not reported twice,
    // before the exploit-intel pass so an instance finding is annotated too.
    findings.push(
      ...(await versionCheckFindings(
        fingerprintItems,
        findings,
        normalizedUrl,
      )),
    );

    // Worst first. SEVERITY_PRIORITY counts UP with severity, so this
    // comparator subtracts b from a, unlike the local table it replaced
    // (which counted critical down from 0). ref: AUDIT-013#dup-02
    findings.sort(
      (a, b) => SEVERITY_PRIORITY[b.severity] - SEVERITY_PRIORITY[a.severity],
    );

    // Post-processing enrichment: attach CISA KEV / FIRST.org EPSS
    // exploit-likelihood intel to any finding that names a CVE in its own
    // text. Fail-open (see cve-enrichment.ts) — a network hiccup or a
    // self-hosted instance with no outbound internet never fails the scan,
    // it just means findings come back without this annotation.
    findings = await enrichFindingsWithExploitIntel(findings);

    // Adaptive confidence: discounts a finding's confidence when its check
    // has a real, statistically meaningful false-positive rate from user
    // feedback (see adaptive-confidence.ts). Fail-open, same as the pass
    // above -- never fails the scan.
    findings = await applyAdaptiveConfidence(findings);
    const checkOverrides = await snapshotCheckOverrides();

    // Safety-net pass: every finding in the response carries a CVSS 3.1
    // vector/score regardless of which check constructed it (see
    // lib/scanner/cvss.ts's own header comment for why this runs once here
    // rather than being threaded through every Vulnerability literal).
    findings = attachCvssScores(findings);

    // Full structured DNS record set, resolved in the DNS branch and left in
    // the per-host side channel (lib/scanner/dns-records.ts). Absent for
    // raw-IP or unreachable targets, so only stored when present -- exactly
    // like sslGrade below.
    let dnsRecords: ReturnType<typeof readDnsRecords>;
    try {
      dnsRecords = readDnsRecords(new URL(normalizedUrl).hostname);
    } catch {
      /* malformed URL: no records */
    }

    // A host that never answered HTTP is told apart (mail-only, DNS-only)
    // from the records the DNS branch has just resolved, which the first
    // classification could not wait for.
    if (detected && !response && !targetType) {
      detected = detectedTarget(
        classifyTarget({
          url: normalizedUrl,
          pageUnreachable: classifierFailure,
          dns: dnsRecords,
        }),
      );
    }

    // Findings the target type makes meaningless leave the score here, before
    // anything counts them, and are kept beside it with the reason.
    let notApplicable: NotApplicableFinding[] = [];
    if (detected) {
      ({ findings, notApplicable } = splitNotApplicable(
        findings,
        detected.profile,
      ));
    }

    // Built from every finding's check id, the not-applicable ones included:
    // a stack trace on a JSON API is still a verbose error. Nothing that
    // scores the scan reads it.
    const apiQuality = await finishApiQuality(apiQualityPromise, [
      ...findings,
      ...notApplicable.map((na) => na.finding),
    ]);

    const incomplete = [
      ...asyncResult.incomplete,
      ...(syncResult.checksErrored > 0 || scriptsCutOff
        ? [PAGE_CHECKS_INCOMPLETE]
        : []),
      ...(pageBlocked ? [BOT_CHALLENGE_INCOMPLETE] : []),
      ...(pageUnreachable ? [PAGE_UNREACHABLE_INCOMPLETE] : []),
    ];

    // The owner's false-positive verdicts apply here, at finalise, not only on
    // the scan the verdict was given on: a critical they ruled out on Monday
    // used to be back in Tuesday's headline, grade, dashboard and scheduled
    // email. Every finding stays in the row; scoreFindings decides what
    // counts. The grade, the danger score, the safety rating and the engine
    // confidence are stored rather than recomputed per render so the badge
    // and the record agree even if a mapping is retuned (AUDIT-014#comp-03),
    // and safetyRating is stored so the badge never has to parse the findings
    // to colour itself. A failed verdict read counts everything.
    const suppressedIds = await getFalsePositiveIds(authedUserId);
    const score = scoreFindings(findings, suppressedIds, {
      incomplete,
      scanners: selectedScanners ?? undefined,
    });
    const summary = score.summary;
    const previous = await diffAgainstPreviousScan(
      authedUserId,
      normalizedUrl,
      scanId,
      findings,
      checkOverrides,
      detected?.profile ?? FULL_PROFILE,
    );

    // Only a full scan compares grades: a few chosen categories, or a scan
    // that did not finish, grades less than the whole site.
    const diffAgainst = previous?.diff;
    const previousGrade =
      previous &&
      !selectedScanners?.length &&
      incomplete.length === 0 &&
      !asyncResult.timedOut
        ? await previousCompleteGrade(
            previous.diff.previousScanId,
            previous.previousFindings,
            suppressedIds,
            plannedTotal,
            detected?.profile ?? FULL_PROFILE,
          )
        : undefined;

    // SSL/TLS letter grade, computed inside checkTLSCert during the TLS branch
    // and left in a per-host side channel (lib/scanner/ssl-grade.ts). Absent
    // for HTTP-only or unreachable targets, so it is only stored when present
    // -- a missing grade must never render as "F". The certificate's end date
    // comes from the same handshake and is kept the same way, for the expiry
    // warnings (lib/notifications/cert-expiry.ts).
    let sslGrade: string | undefined;
    let tlsNotAfter: string | undefined;
    try {
      const host = new URL(normalizedUrl).hostname;
      sslGrade = readSslGrade(host);
      tlsNotAfter = readTlsNotAfter(host);
    } catch {
      /* malformed URL: no grade */
    }

    // Multi-source threat-intel summary, aggregated during the reputation
    // branch and left in the same per-host side channel
    // (lib/scanner/reputation-lookup.ts). Absent when no source produced a
    // verdict (raw IP with Web Risk unconfigured) or the branch timed out, so
    // only stored when present -- exactly like sslGrade / dnsRecords above.
    let threatIntel: ReturnType<typeof readThreatIntel>;
    try {
      threatIntel = readThreatIntel(new URL(normalizedUrl).hostname);
    } catch {
      /* malformed URL: no summary */
    }

    const pageUrl = finalScanUrl ?? normalizedUrl;
    const scamCheck = domainAgePromise
      ? await scamCheckForScan({
          url: pageUrl,
          read: () =>
            response
              ? readPage(pageUrl, response.status, headers, bodyForChecks)
              : { page: null, unread: "pageUnreachable" },
          findings,
          threatIntel,
          age: await domainAgePromise,
        })
      : undefined;

    // Auto-discovered subdomains, captured concurrently above and left in the
    // per-host side channel (lib/scanner/subdomain-auto.ts). autoDiscover
    // never rejects, so this await is safe; it settles once the cache lookup
    // is done, not once a fresh sweep is. Absent when this domain was not
    // already cached or has no subdomains, so the panel simply does not
    // render and the owner keeps the manual "Discover" button.
    let lateSweep: Awaited<typeof autoSubdomainsPromise>;
    try {
      lateSweep = await autoSubdomainsPromise;
    } catch {
      /* never: autoDiscoverSubdomains swallows its own errors */
    }
    let subdomains: ReturnType<typeof readSubdomains>;
    try {
      subdomains = readSubdomains(new URL(normalizedUrl).hostname);
    } catch {
      /* malformed URL: no subdomains */
    }

    // Opt-in page screenshot reference, captured concurrently above. The
    // promise never rejects (captureAndStoreScreenshot swallows every
    // failure and resolves null), so this await just settles the bounded
    // capture before result_meta is written. null when the user did not opt
    // in, BrowserBase is unconfigured, the meter was exhausted, or capture
    // failed -- only the tiny reference is stored, never the image bytes.
    let screenshot: ScanScreenshotRef | null = null;
    try {
      screenshot = await screenshotPromise;
    } catch {
      /* never: captureAndStoreScreenshot swallows its own errors */
    }

    // Measure duration HERE -- after the screenshot await -- not right after the
    // checks finish. The scan isn't marked complete until this point, so this is
    // the wall-clock the user actually waits on the loading page. Computing it
    // earlier reported only the checks time (e.g. 1.8s) while the user waited
    // for the metered screenshot capture too (e.g. 11s), so the stored duration
    // and the loading page disagreed.
    const duration = Date.now() - startTime;

    const scannedAt = new Date().toISOString();

    const applied = await finalizeScanSuccess(scanId, {
      summary,
      findings,
      duration,
      scannedAt,
      responseHeaders: redactedHeaders,
      resultMeta: {
        checksRun: syncResult.checksRun,
        // Only written when a detector actually threw. Its absence is the
        // normal case; its presence is the operator-visible record that this
        // scan ran with a broken check, which the console.error in engine.ts
        // names. ref: AUDIT-012#obs-01
        ...(syncResult.checksErrored > 0
          ? {
              checksErrored: syncResult.checksErrored,
              erroredChecks: syncResult.erroredChecks,
            }
          : {}),
        ...scoreMeta(score),
        ...(pageInfo ? { page: pageInfo } : {}),
        ...(detected ? { target: detected.target } : {}),
        ...(notApplicable.length > 0 ? { notApplicable } : {}),
        ...(skippedCategories.length > 0 ? { skippedCategories } : {}),
        ...(diffAgainst ? { diffAgainst } : {}),
        ...(previousGrade ? { previousGrade } : {}),
        // A chosen subset grades less than the whole site, so the benchmark
        // leaves this scan out of its samples.
        ...(selectedScanners?.length ? { scanners: selectedScanners } : {}),
        // Stored so the next scan's diff and regression alert can tell a check
        // an admin hid or showed as info from one the site fixed or broke.
        ...(Object.keys(checkOverrides).length > 0 ? { checkOverrides } : {}),
        ...(sslGrade ? { sslGrade } : {}),
        ...(tlsNotAfter ? { tlsNotAfter } : {}),
        ...(dnsRecords ? { dnsRecords } : {}),
        ...(subdomains ? { subdomains } : {}),
        ...(lateSweep && !subdomains ? { subdomainsSkipped: true } : {}),
        ...(screenshot ? { screenshot } : {}),
        ...(portScanResult ? { portScan: portScanResult } : {}),
        ...(portScan && !portScanResult ? { portScanSkipped: true } : {}),
        ...(threatIntel ? { threatIntel } : {}),
        ...(scamCheck ? { scamCheck } : {}),
        ...(softwareInventory?.inventory
          ? { softwareInventory: softwareInventory.inventory }
          : {}),
        ...(apiQuality ? { apiQuality } : {}),
        ...(incomplete.length > 0 ? { incomplete } : {}),
        // Why there is no page behind this result (a fixed sentence, a code
        // and, for an off-host redirect, where it pointed), so the report can
        // say the page was not checked and why instead of showing a scan that
        // looks complete.
        ...(pageUnreachable ? { pageUnreachable } : {}),
        // What answered in place of the page, so the report can show the
        // status and the server that refused the scanner rather than only
        // that it did.
        ...(pageBlocked && response
          ? {
              pageBlocked: {
                status: response.status,
                server: headers.get("server"),
              },
            }
          : {}),
        // If the fetch followed a redirect to a different page (e.g. an
        // auth-gated page bouncing to /login), record what happened so the UI
        // can warn "this scan is of the page it landed on, not the one you
        // asked for". finalScanUrl is only set when it actually differed.
        ...(() => {
          const redirect = finalScanUrl
            ? classifyRedirect(normalizedUrl, finalScanUrl)
            : null;
          return redirect ? { redirect } : {};
        })(),
      },
    });

    // Row already reached a terminal state (watchdog timeout or
    // cancellation raced this completion). Don't fire notifications or
    // webhooks for a result nobody will see.
    if (!applied) {
      // A cancel is the owner (or staff) getting what they asked for and
      // needs no line. A watchdog, or a sweep that beat a scan still running,
      // means a scan that really did finish its work lost the race, and a
      // rising count of those is how a time limit that is set too tight shows
      // up. It used to return here without a trace. cancelSignal.aborted
      // stays true after the flag is cleared, which finalizeScanSuccess has
      // already done by this point.
      if (timedOut || !cancelSignal.aborted) {
        logError(
          "scan",
          "scan finished after its row was already closed; result discarded",
          undefined,
          {
            scanId,
            userId: authedUserId,
            source,
            lateByMs: Math.max(0, duration - scanTimeoutSeconds * 1000),
            findingsCount: findings.length,
          },
        );
      }
      return;
    }

    if (lateSweep && !subdomains) {
      void saveLateSubdomains(scanId, lateSweep.sweep);
    }
    // finalizeScanSuccess counts every finding into findings_count, which the
    // list views read. When verdicts left some out, the column has to agree
    // with summary.total or the same scan reads "5 findings" in History over a
    // breakdown that sums to 4. Only on that path, and only while the row is
    // still the completed one this scan wrote.
    if (score.findingsCount !== findings.length) {
      await pool
        .query(
          `UPDATE scan_history SET findings_count = $1
            WHERE id = $2 AND status = 'completed'`,
          [score.findingsCount, scanId],
        )
        .catch((err: unknown) =>
          logError("scan", "could not store the active findings count", err, {
            scanId,
          }),
        );
    }

    // The column the history filter reads; result_meta.target has the rest.
    if (detected) {
      await pool
        .query(
          `UPDATE scan_history SET target_type = $1, target_type_source = $2
            WHERE id = $3 AND status = 'completed'`,
          [detected.target.type, detected.target.source, scanId],
        )
        .catch((err: unknown) =>
          logError("scan", "could not store the target type", err, { scanId }),
        );
    }

    // Every notification this scan produces (scan-complete email,
    // critical/high regression alert, and every webhook the owner or the
    // scan's team registered) is one shared tail, so the four other ways a
    // scan can be produced fire the same set instead of silently firing
    // none. See lib/webhooks/scan-notifications.ts. Detached: a webhook is
    // allowed up to 25s of retry and the scan must not wait on it, and the
    // helper never rejects.
    void notifyScanComplete({
      userId: authedUserId,
      scanId,
      // normalizedUrl, not finalScanUrl: this is the key the regression diff
      // looks up prior scans by, and it is also what scan_history.url holds
      // (finalizeScanSuccess never rewrites it), so the two always agree.
      // Passing the landed URL here would make every scan that followed a
      // redirect read as the first scan of a new target.
      target: { kind: "url", value: normalizedUrl },
      summary,
      findings,
      duration,
      scannedAt,
      incomplete,
      silenceRoutineEmail,
      checkOverrides,
      siteGrade: score.siteGrade,
    });
  } catch (error) {
    if (timedOut) {
      // The watchdog got there first and has logged it. This write is normally
      // a no-op behind its guard; it is here so that when the job's own catch
      // outruns the watchdog's write, the row still says timeout and not a
      // cancel nobody asked for.
      await finalizeScanFailure(scanId, timeoutReason, "timeout");
    } else if (
      error instanceof ScanCancelledError ||
      isCancelled(scanId) ||
      cancelSignal.aborted
    ) {
      // Checked on the flag and the signal, not only on the error type. A
      // cancel during the page fetch surfaces as the fetch's own abort error,
      // not as a ScanCancelledError, so it used to fall through to the branch
      // below and land in the admin error log as a scan failure. Nothing here
      // is an error: the user (or staff) stopped it.
      await finalizeScanFailure(scanId, SCAN_CANCELLED_MESSAGE, "cancelled");
    } else {
      const message =
        error instanceof Error
          ? error.message
          : "An unexpected error occurred during the scan.";
      const kind =
        error instanceof ScanTargetError ? error.failureKind : "internal";
      // A target the scanner is not allowed to reach is the guard working: it
      // is recorded on the row and nowhere else. Anything the engine failed
      // at gets the Error itself, with the ids that find the row again. Only
      // the message used to be logged, so the stack was dropped and two scans
      // failing the same way within five seconds collapsed into one row.
      if (kind === "internal") {
        logError("scan", "scan failed", error, {
          scanId,
          userId: authedUserId,
          source,
          url: normalizedUrl,
        });
      }
      await finalizeScanFailure(scanId, message, kind);
    }
  } finally {
    clearTimeout(watchdog);
    // Land any coalesced progress and stop the flush timer. ref: AUDIT-012#perf-12
    flushProgress();
    // The cancellation controller must outlive the work, not the row. The
    // finalize helpers clear it too, but a path that returns without reaching
    // one of them (e.g. the `!applied` early return above) would otherwise
    // leave the entry in the module-level map forever.
    // ref: AUDIT-012#abuse-06
    clearCancel(scanId);
  }
}
