/**
 * Scan execution.
 *
 * `registry.ts` owns the check inventory: the legacy `(url, headers, body)`
 * detector map, and the `PageCheck` definitions from `checks/page-checks/**`.
 * This module is where a single response actually gets evaluated against
 * both: it builds the parsed `PageContext` once, runs every applicable
 * check, skips (and counts) checks whose declared requirements the response
 * does not meet, and deduplicates the result before handing it back to a
 * route handler.
 *
 * A single slow or throwing check must not take down the scan: every call
 * into a check is wrapped so one bad detector degrades to a missing finding,
 * not a failed response.
 */

import { globalSingleton } from "@/lib/runtime/global-singleton";
import {
  CheckClock,
  guardedCheck,
  inputCharsOf,
  PAGE_TIME_LIMIT_MS,
  PARSE_TIME_LIMIT_MS,
  type Outcome,
  wasCutOff,
  yieldToEventLoop,
} from "./check-guard";
import type { Category, ScanProgressHook, Vulnerability } from "./types";
import { ALL_CATEGORIES } from "./types";
import { getChecksByCategory } from "./registry";
import { pageChecks, pageCheckGroups } from "./checks/page-checks";
import {
  requirementsMet,
  METHOD_CONFIDENCE,
  type PageCheck,
  type CheckHit,
} from "./check-types";
import { buildPageContext, type PageContext } from "./page-context";
import {
  runsNoPageChecks,
  scopeApplies,
  scopeOf,
  type CheckScope,
  isMarkdownFile,
  readsMarkdown,
  type ResponseInfo,
} from "./response-scope";
import { dedupeFindings } from "./dedupe";
import { generateId, hitDistinguisher } from "./_helpers";
import { logError } from "@/lib/logging/log";
import { currentScanId } from "@/lib/database/request-context";

export interface SyncCheckResult {
  findings: Vulnerability[];
  /** Checks that were invoked and reached a conclusion (finding or not). */
  checksRun: number;
  /** Checks skipped because the response did not meet their declared `needs`. */
  checksSkipped: number;
  /**
   * Checks that threw. They reached no conclusion, so they are excluded from
   * `checksRun` rather than counted as clean, and each one's id is logged (see
   * the catch blocks in `runSyncChecks`). Previously both catch blocks were
   * bare `catch {}` with no logging and no counter, so a detector that started
   * throwing, on a null field, a new HTML shape, a changed third-party
   * response, silently stopped producing findings while the user was still
   * shown the full checks-run count and a clean result. With 310+ checks that
   * could stay broken across releases with no signal to anyone.
   * ref: AUDIT-012#obs-01
   */
  checksErrored: number;
  /**
   * The ids of those checks. The count alone told an operator that something
   * broke and not what, and the console line that named it is gone by the
   * time anyone looks at the scan.
   */
  erroredChecks: string[];
  /** Findings folded into another finding as duplicates of the same issue. */
  deduped: number;
}

/**
 * The `ScanResult.incomplete` key for a scan in which at least one page check
 * threw. Such a check reached no conclusion, so its area was not checked, and
 * a zero-finding result must not read as clean because of it: every result
 * surface already says so for anything listed in `incomplete`.
 */
export const PAGE_CHECKS_INCOMPLETE = "page-checks";

/**
 * The page-check result for a scan that has no page to check: a raw IP
 * target, or a site that answered with a bot challenge instead of its page
 * (lib/scanner/bot-challenge.ts). A fresh object each time, since callers
 * own the findings array they are handed.
 */
export function noPageChecks(): SyncCheckResult {
  return {
    findings: [],
    checksRun: 0,
    checksSkipped: 0,
    checksErrored: 0,
    erroredChecks: [],
    deduped: 0,
  };
}

/** Checks about how a password is asked for, which only the 401 itself shows. */
export const PASSWORD_PROMPT_CHECKS: ReadonlySet<string> = new Set([
  "basic-auth-over-http",
]);

/**
 * The page checks for a site that refused the scanner. A 401 is still no page
 * to grade, but it is the one answer that shows how the password is asked for.
 */
export function refusedPageChecks(
  status: number,
  url: string,
  headers: Headers,
  categories: Category[] | null,
  fetchedUrl?: string,
): SyncCheckResult {
  if (status !== 401) return noPageChecks();
  return runSyncChecks(
    url,
    headers,
    "",
    categories,
    undefined,
    fetchedUrl,
    undefined,
    PASSWORD_PROMPT_CHECKS,
  );
}

/**
 * Dedupe a whole scan's findings: the page checks' own results together with
 * everything that answered later (the async DNS, TLS and live-fetch checks,
 * active probes, OSV.dev). runSyncChecks dedupes the page checks alone, and
 * that pass never saw an async finding, so a merge rule naming one did
 * nothing in a real scan: the live GraphQL query and the two keyword checks
 * still arrived as three findings. Every path that combines the two calls
 * this once over the combined list.
 */
export function dedupeScanFindings(findings: Vulnerability[]): Vulnerability[] {
  return dedupeFindings(findings, pageCheckGroups).findings;
}

function hitToVulnerability(
  check: PageCheck,
  hit: CheckHit,
  url: string,
  distinguish: boolean,
): Vulnerability {
  const confidence =
    hit.confidence ?? check.confidence ?? METHOD_CONFIDENCE[check.method];
  return {
    id: generateId(
      check.id,
      url,
      distinguish ? hitDistinguisher(hit) : undefined,
    ),
    title: check.title,
    severity: hit.severity ?? check.severity,
    category: check.category,
    description: check.description,
    evidence: hit.evidence,
    riskImpact: check.riskImpact,
    explanation: check.explanation,
    fixSteps: check.fixSteps,
    codeExamples: check.codeExamples,
    references: check.references ?? [],
    // A pack page check (lib/scanner/packs) carries these; a PageCheck does not.
    ...("cwe" in check && typeof check.cwe === "string"
      ? { cwe: check.cwe }
      : {}),
    ...("owasp" in check && typeof check.owasp === "string"
      ? { owasp: check.owasp }
      : {}),
    confidence,
    detectionMethod: check.method,
    evidenceExcerpts: hit.excerpts,
    ...(hit.component ? { component: hit.component } : {}),
  };
}

/**
 * The categories that genuinely have synchronous work to do for the given
 * filter: at least one legacy detector or one `PageCheck` registered
 * against them. `dns`, `tls` and `email` are declared `Category` values but
 * carry zero synchronous checks (they are dispatched from the async layer
 * instead, see async-checks.ts), so they never appear here — reporting
 * progress for a category that does nothing would not be "what genuinely
 * just happened."
 *
 * Exported so a caller (the scan route) can size a progress denominator
 * before calling `runSyncChecks`, using the exact same set `runSyncChecks`
 * will iterate — one source of truth for "what will actually run."
 */
export function getPlannedSyncCategories(
  categories?: Category[] | null,
): Category[] {
  const allowedCategories =
    categories && categories.length > 0 ? new Set(categories) : null;
  const candidateCategories = allowedCategories
    ? ALL_CATEGORIES.filter((c) => allowedCategories.has(c))
    : ALL_CATEGORIES;
  const applicablePageChecks = allowedCategories
    ? pageChecks.filter((c) => allowedCategories.has(c.category))
    : pageChecks;

  return candidateCategories.filter((category) => {
    if (getChecksByCategory([category]).length > 0) return true;
    return applicablePageChecks.some((c) => c.category === category);
  });
}

/**
 * Run every synchronous check, the legacy detector map plus the
 * `PageCheck` set, against a single response.
 *
 * `body` should already be capped by the caller; this function does not
 * enforce a size limit itself.
 *
 * `onProgress`, when given, is called once per category as it starts and
 * again when it finishes, in the same order `getPlannedSyncCategories`
 * reports. It is not wrapped in the per-check try/catch below: a hook that
 * throws (for example to signal the scan was cancelled) aborts the rest of
 * this function and propagates to the caller, which is deliberate.
 */
export function runSyncChecks(
  url: string,
  headers: Headers,
  body: string,
  categories?: Category[] | null,
  onProgress?: ScanProgressHook,
  fetchedUrl?: string,
  responseInfo?: ResponseInfo,
  only?: ReadonlySet<string>,
): SyncCheckResult {
  const pass = checkPasses(
    url,
    headers,
    body,
    categories,
    onProgress,
    fetchedUrl,
    responseInfo,
    only,
  );
  let step = pass.next();
  while (!step.done) step = pass.next();
  return step.value;
}

/**
 * The same work as `runSyncChecks`, with the event loop released as it goes.
 *
 * Measured on this check set (1MB body, the cap execute-scan.ts applies):
 * `runSyncChecks` blocks for ~1.2s straight, ~355ms at 250KB, ~63ms at 50KB.
 * In a single persistent Node process that is 1.2 seconds during which every
 * other in-flight scan, every status poll and every unrelated request is
 * stalled, because none of it is waiting on I/O: it is one uninterrupted
 * synchronous block. Driven this way the same work takes the same total time
 * (~1.05s measured, the macrotask hops are a rounding error) but the longest
 * uninterrupted block drops to ~200ms.
 *
 * That ~200ms floor is `buildPageContext`, the one-shot HTML parse below: no
 * individual check comes close (the slowest legacy detector measured 30ms,
 * the slowest PageCheck 13ms). Splitting it further would mean an incremental
 * parser, which is a different piece of work.
 *
 * `runSyncChecks` stays exported, but nothing in the request path calls it any
 * more. This used to say it was kept for "the bulk and authenticated scan
 * routes", on the grounds that the extra await "would change their control
 * flow for no benefit (they already run one page at a time)". Both halves of
 * that were wrong by the end. Bulk scans go through execute-bulk-scan.ts into
 * executeScan(), which yields; and running one page at a time is a fact about
 * the caller, while the cost of blocking is paid by every other scan and
 * status poll sharing the process - which is what the paragraph above this one
 * measures. The authenticated route now yields too.
 *
 * What it is still for is the test suite, which drives the check loop
 * synchronously in four files and has no reason not to. Both variants share
 * the generator below, so there is one implementation of the loop either way.
 * ref: AUDIT-011#scan-06
 */
export async function runSyncChecksYielding(
  url: string,
  headers: Headers,
  body: string,
  categories?: Category[] | null,
  onProgress?: ScanProgressHook,
  fetchedUrl?: string,
  responseInfo?: ResponseInfo,
  only?: ReadonlySet<string>,
): Promise<SyncCheckResult> {
  const pass = checkPasses(
    url,
    headers,
    body,
    categories,
    onProgress,
    fetchedUrl,
    responseInfo,
    only,
  );
  let step = pass.next();
  while (!step.done) {
    await yieldToEventLoop();
    step = pass.next();
  }
  return step.value;
}

/** Every check's scope by its id: a fact about the check, not the page. */
const scopes = globalSingleton(
  "vulnradar.scanner.engine.scopes",
  () => new Map<string, CheckScope>(),
);

/**
 * The check loop itself, with `yield` at every point where it is safe to let
 * the process do something else, so a caller can decide whether to run it
 * straight through or to release the event loop at each one. Not exported:
 * `runSyncChecks` and `runSyncChecksYielding` above are the two supported
 * ways to drive it.
 */
function* checkPasses(
  url: string,
  headers: Headers,
  body: string,
  categories?: Category[] | null,
  onProgress?: ScanProgressHook,
  /**
   * The URL the headers and body really came from, when the fetch followed a
   * redirect. Detectors judge THIS: `headers` belong to it, and a scheme-gated
   * check reading the requested URL instead got the protocol wrong. A scan
   * requested as http://example.com that redirects to https://example.com
   * was told it had no TLS at all (deprecated-tls, high) while HSTS on the
   * HTTPS response it actually inspected was never checked (hsts-missing
   * returns early for any non-https URL), and mixed-content and form-action
   * were skipped on a real HTTPS page.
   *
   * `url` stays the identity: finding ids are keyed on it, as are triage marks
   * and regression baselines, so a redirect never changes a finding's id.
   */
  fetchedUrl?: string,
  /**
   * What the response was (status, media type, verdict). Decides which checks
   * are meaningful on it: see response-scope.ts. Absent means a bare page, so
   * every check runs, as before.
   */
  responseInfo?: ResponseInfo,
  /** Run these check ids and no others of the chosen categories. */
  only?: ReadonlySet<string>,
): Generator<void, SyncCheckResult, void> {
  if (runsNoPageChecks(responseInfo)) return noPageChecks();
  const detectUrl = fetchedUrl ?? url;
  const allowedCategories =
    categories && categories.length > 0 ? new Set(categories) : null;
  const applicablePageChecks = pageChecks.filter(
    (c) =>
      (!allowedCategories || allowedCategories.has(c.category)) &&
      (!only || only.has(c.id)),
  );
  const pageChecksOf = Map.groupBy(applicablePageChecks, (c) => c.category);
  const iterCategories = getPlannedSyncCategories(categories);

  // Only built when at least one PageCheck will actually run, same as
  // before this function grouped its work by category.
  //
  // Yield first. This parse is the single longest uninterruptible span in the
  // whole pass (~200ms on a 1MB body, measured), so the process gets a turn
  // immediately before it rather than arriving at it mid-backlog.
  yield;
  const inputChars = inputCharsOf(detectUrl, headers, body);
  let ctx: PageContext | null = null;
  if (applicablePageChecks.length > 0) {
    try {
      ctx = guardedCheck(
        () => buildPageContext(detectUrl, headers, body),
        inputChars,
        PARSE_TIME_LIMIT_MS,
      );
    } catch (err) {
      // Too much to read in time: the checks that need it did not run.
      if (!wasCutOff(err)) throw err;
    }
    yield;
  }

  const findings: Vulnerability[] = [];
  let legacyRun = 0;
  let checksSkipped = 0;
  let checksErrored = 0;
  const erroredChecks: string[] = [];

  const clock = new CheckClock();
  const notReached: string[] = [];
  const didNotRun = (checkId: string): void => {
    checksErrored++;
    erroredChecks.push(checkId);
    notReached.push(checkId);
  };
  const applies: Record<CheckScope, boolean> = {
    any: scopeApplies("any", responseInfo),
    origin: scopeApplies("origin", responseInfo),
    "html-document": scopeApplies("html-document", responseInfo),
  };
  const isMarkdown = isMarkdownFile(detectUrl, responseInfo);
  const inScope = (id: string, checkCategory: Category): boolean => {
    if (isMarkdown && !readsMarkdown(id, checkCategory)) {
      checksSkipped++;
      return false;
    }
    let scope = scopes.get(id);
    if (!scope) scopes.set(id, (scope = scopeOf(id, checkCategory)));
    if (applies[scope]) return true;
    checksSkipped++;
    return false;
  };

  type Job = {
    id: string;
    category: Category;
    run: () => Vulnerability[] | "skipped";
  };
  const jobs: Job[] = [];
  // Null only when no page check runs, or the page could not be read in time.
  const page = ctx;
  for (const category of iterCategories) {
    const catLegacyChecks = getChecksByCategory([category]).filter(
      (check) => !only || only.has(check.checkId ?? ""),
    );
    legacyRun += catLegacyChecks.length;
    for (const check of catLegacyChecks) {
      if (!inScope(check.checkId ?? "", category)) continue;
      jobs.push({
        id: check.checkId ?? "unknown",
        category,
        run: () => {
          const finding = check(detectUrl, headers, body, url);
          return finding ? [finding] : [];
        },
      });
    }
    for (const check of pageChecksOf.get(category) ?? []) {
      if (!inScope(check.id, category)) continue;
      if (!page) {
        didNotRun(check.id);
        continue;
      }
      jobs.push({
        id: check.id,
        category,
        run: () => {
          if (!requirementsMet(check, page)) return "skipped";
          const result = check.run(page);
          if (!result) return [];
          // A check that reports several things on one page returns an array,
          // and an array always gets each hit folded into its id, even when
          // it holds one hit this run. Deciding by the hit count instead
          // changed a hit's id the moment a second one appeared or went
          // away, so its false-positive mark and remediation status stopped
          // applying and the regression email reported it as new. A check
          // that returns a single CheckHit (the overwhelming majority) keeps
          // the id it always had. The shape of the return value is the
          // per-check declaration: a check that can return several hits
          // returns an array every time.
          const distinguish = Array.isArray(result);
          return (distinguish ? result : [result]).map((hit) =>
            hitToVulnerability(check, hit, url, distinguish),
          );
        },
      });
    }
  }

  // The checks of every category run as one list, in groups of up to 50 ms
  // with a yield after each. A group per category started a guard thread for
  // each, which cost a small page several times what its checks did.
  // ref: AUDIT-011#scan-06
  const calls = jobs.map((job) => job.run);
  let outcomes: Outcome<ReturnType<Job["run"]>>[] = [];
  let next = 0;
  let ranTo = 0;
  for (const category of iterCategories) {
    onProgress?.(category, "start");
    // Where this category's own findings begin, so the "done" event below can
    // report exactly what it turned up without the consumer having to diff
    // anything. ref: AUDIT-014#scanui-02
    const categoryFindingsFrom = findings.length;

    for (; jobs[next]?.category === category; next++) {
      const { id } = jobs[next]!;
      if (next >= ranTo) {
        if (clock.isUp) {
          didNotRun(id);
          continue;
        }
        outcomes = clock.runSome(calls, next, inputChars);
        ranTo = next + outcomes.length;
        yield;
      }
      const outcome = outcomes[outcomes.length - (ranTo - next)]!;
      if ("error" in outcome) {
        // One bad detector must not take the scan down with it, but it must
        // not disappear either: a throwing check reached no conclusion, so it
        // is neither a finding nor evidence of a clean result.
        checksErrored++;
        erroredChecks.push(id);
        logError(
          "scanner",
          `check "${id}" threw and did not run`,
          outcome.error,
          { scanId: currentScanId() ?? undefined, url },
        );
      } else if (outcome.value === "skipped") checksSkipped++;
      else findings.push(...outcome.value);
    }

    // Built only when something is listening: an unused slice per category is
    // pure allocation on the path runSyncChecks drives with no hook at all.
    if (onProgress) {
      onProgress(category, "done", {
        newFindings: findings
          .slice(categoryFindingsFrom)
          .map((f) => ({ severity: f.severity, title: f.title })),
      });
    }
  }

  // One line for all of them: a line each would fill the error log.
  if (notReached.length > 0) {
    logError(
      "scanner",
      `page time limit reached, ${notReached.length} checks did not run`,
      new Error(
        ctx || applicablePageChecks.length === 0
          ? `Checks took longer than ${PAGE_TIME_LIMIT_MS} ms`
          : `Reading the page took longer than ${PARSE_TIME_LIMIT_MS} ms`,
      ),
      { scanId: currentScanId() ?? undefined, url },
    );
  }

  const deduped = dedupeFindings(findings, pageCheckGroups);

  return {
    findings: deduped.findings,
    // A check that threw is subtracted here. It was previously counted as
    // run, so the checksRun figure shown to the user was inflated by exactly
    // the number of broken detectors: the scan claimed to have checked things
    // it had not. ref: AUDIT-012#obs-01
    checksRun:
      legacyRun + applicablePageChecks.length - checksSkipped - checksErrored,
    checksSkipped,
    checksErrored,
    erroredChecks,
    deduped: deduped.merged,
  };
}
