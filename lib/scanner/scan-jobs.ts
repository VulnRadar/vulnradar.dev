/**
 * Background scan job bookkeeping, shared by `app/api/v3/scan/route.ts` and
 * `app/api/v3/scan/crawl/route.ts`.
 *
 * A scan now runs detached from the HTTP request that started it (see those
 * route files for why that is safe in this single-process deployment). This
 * module is the small set of primitives both routes need to make that
 * honest: persisting real progress as `runSyncChecks` / `runAsyncChecksDetailed`
 * report it, a cancellation flag checked between categories, and a watchdog
 * that fails a scan that runs past its time budget instead of leaving it
 * stuck at "running" forever.
 *
 * Cancellation is in-memory and per-process. It is not durable across a
 * restart, and a scan whose process dies mid-run is left at "running" with
 * no in-process timer left to rescue it: a documented limitation of a
 * single, persistent Node process, not a bug within one process's lifetime.
 * `sweepStaleScans` at the bottom of this file is the durable backstop, run
 * at boot and on a timer by lib/scanner/stale-scan-sweep.ts.
 */

import pool from "@/lib/database/db";
import type { ScanProgressHook, ScanTarget, Vulnerability } from "./types";
import type { FailureKind } from "./failure-kinds";
import { upsertHostReputation } from "./host-reputation";
import {
  saveAutoTags,
  maybeSuggestAiTag,
  loadPromotedRules,
} from "@/lib/tags/auto-tags";
import { getSettings } from "@/lib/config/runtime-config";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { redactSensitiveResponseHeaders } from "./response-headers";
import {
  SCAN_INTERRUPTED_MESSAGE,
  SCAN_STALE_MESSAGE,
} from "./failure-messages";

/** Thrown by a progress hook when the scan it belongs to has been cancelled. */
export class ScanCancelledError extends Error {
  constructor() {
    super("Cancelled");
    this.name = "ScanCancelledError";
  }
}

/**
 * Scans flagged for cancellation. On globalThis rather than at module scope:
 * Next bundles this file once per runtime layer, so the cancel route and the
 * job it was cancelling could each hold their own Set, and a cancelled
 * scheduled scan kept running because the flag landed in a copy the job never
 * read.
 */
const cancelledScans = globalSingleton(
  "vulnradar.scanJobs.cancelledScans",
  () => new Set<number>(),
);

/**
 * Per-scan AbortControllers, lazily created by `getCancelSignal`. Separate
 * from `cancelledScans` above: that Set is checked between categories by
 * `onProgress`, which is enough for work that hasn't started yet, but does
 * nothing for a request already in flight (e.g. an active-probe form
 * submission mid-request when cancellation is requested). A signal aborts
 * that request itself instead of only stopping the next one from starting.
 * Shared across bundle copies for the same reason as the Set.
 */
const cancelControllers = globalSingleton(
  "vulnradar.scanJobs.cancelControllers",
  () => new Map<number, AbortController>(),
);

/**
 * How long a cancellation flag lives when nothing clears it.
 *
 * The running job clears its own flag when it stops. This covers the case
 * where there is no job to stop: the row was cancelled after a restart, or
 * the job died without running its cleanup. Comfortably past the longest
 * watchdog (900s for a crawl), so it can never forget a scan that is still
 * going.
 */
const CANCEL_FLAG_TTL_MS = 20 * 60 * 1000;

/** Flag a scan for cancellation. Checked the next time it reports progress,
 *  and immediately aborts any in-flight work holding this scan's signal
 *  (see `getCancelSignal`). */
export function requestCancel(scanId: number): void {
  cancelledScans.add(scanId);
  cancelControllers.get(scanId)?.abort();
  const forget = setTimeout(() => {
    cancelledScans.delete(scanId);
    cancelControllers.delete(scanId);
  }, CANCEL_FLAG_TTL_MS);
  forget.unref?.();
}

/**
 * A per-request timeout that also aborts the moment the scan is cancelled.
 *
 * Every scan fetch passed only its own timeout, so cancelling a scan left its
 * in-flight request to the target running to completion.
 */
export function requestSignal(
  timeoutMs: number,
  cancelSignal?: AbortSignal,
): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return cancelSignal ? AbortSignal.any([timeout, cancelSignal]) : timeout;
}

export function isCancelled(scanId: number): boolean {
  return cancelledScans.has(scanId);
}

/** Forget a scan's cancellation flag once it has reached a terminal state. */
export function clearCancel(scanId: number): void {
  cancelledScans.delete(scanId);
  cancelControllers.delete(scanId);
}

/**
 * An AbortSignal that fires the instant `requestCancel(scanId)` is called,
 * for callers that need to actually interrupt an in-flight request rather
 * than just check a flag before starting the next unit of work. Pass this
 * into `safeFetch`'s `init.signal` (it combines a caller signal with its
 * own per-request timeout automatically) wherever a check makes real
 * requests to the scan target, most importantly the active-probe checks,
 * which submit real exploit-attempt payloads and must stop sending them the
 * moment a scan is cancelled.
 *
 * Lazily creates the controller on first call so a scan that's never
 * cancelled never pays for one, and immediately returns an already-aborted
 * signal if `requestCancel` already fired before this was first called
 * (closes the race between the two).
 */
export function getCancelSignal(scanId: number): AbortSignal {
  let controller = cancelControllers.get(scanId);
  if (!controller) {
    controller = new AbortController();
    if (isCancelled(scanId)) controller.abort();
    cancelControllers.set(scanId, controller);
  }
  return controller.signal;
}

export interface ProgressTracker {
  /** Pass to `runSyncChecks` / `runAsyncChecksDetailed` (or both). */
  onProgress: ScanProgressHook;
  /**
   * Set (or update) the progress denominator. Safe to call before any
   * progress has been reported (the scan route knows it up front) or, for
   * a crawl, once page discovery has finished and the real total is known.
   */
  setTotal: (total: number) => void;
  /**
   * Write any coalesced progress that has not been flushed yet and cancel the
   * pending flush timer. Call once from the job's `finally` block: it both
   * lands the last progress value (so a poll between the final check and
   * finalize sees the true count) and stops a timer from outliving the job.
   */
  flush: () => void;
}

/**
 * How long progress writes are coalesced for. The status poll runs on a 2s
 * interval (AUDIT-011#scan-03), so sub-second progress precision buys the
 * client nothing and costs a row rewrite of the widest table in the schema.
 */
const PROGRESS_FLUSH_INTERVAL_MS = 500;

/**
 * How many in-progress findings are carried on the status poll.
 *
 * They exist so the wait shows the scan producing something rather than an
 * empty bar, not so a client can read the result early: the authoritative
 * list is written once, by `finalizeScanSuccess`, after `dedupeFindings` has
 * run. That is also why a streamed count can end up HIGHER than the final
 * one, and why a consumer should present these as "found so far" and let the
 * completed result replace them wholesale rather than animating a number
 * downward. ref: AUDIT-014#scanui-02
 */
const MAX_PARTIAL_FINDINGS = 40;

/**
 * Build a progress tracker for one scan job. The returned hook persists
 * `current_category` / `categories_completed` / `categories_total` to
 * `scan_history` as real "start"/"done" events arrive, and throws
 * `ScanCancelledError` on a "start" event if the scan has been flagged for
 * cancellation — which aborts `runSyncChecks` / `runAsyncChecksDetailed`
 * immediately, before the next unit of work begins.
 *
 * Writes are coalesced rather than issued per event. Every event used to fire
 * its own UPDATE, two per category, roughly 40 per default scan and 40 per
 * page on a crawl. Because Postgres is MVCC and scan_history carries the
 * `findings`, `summary`, `response_headers` and `result_meta` JSONB columns,
 * each one wrote a whole new version of the widest row in the schema and left
 * a dead tuple behind, on the one table every list, dashboard and public page
 * reads from. The tracker now keeps the counters in memory and writes at most
 * once per PROGRESS_FLUSH_INTERVAL_MS, in one UPDATE that carries all three
 * columns. ref: AUDIT-012#perf-12
 *
 * Persistence is fire-and-forget (matches every other non-critical-path
 * write in this codebase, e.g. webhook delivery in scan/route.ts): a
 * missed or out-of-order progress write only makes the progress bar
 * briefly stale, never the final result wrong, and the `WHERE status IN
 * ('pending','running')` guard means a write that lands after the scan
 * already reached a terminal state is a harmless no-op.
 */
export function createProgressTracker(scanId: number): ProgressTracker {
  let total = 0;
  let completed = 0;
  let currentCategory: string | null = null;
  let lastWriteAt = 0;
  let dirty = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const partialFindings: { severity: string; title: string }[] = [];

  const write = () => {
    dirty = false;
    lastWriteAt = Date.now();
    void pool
      .query(
        `UPDATE scan_history
         SET current_category = $1, categories_completed = $2, categories_total = $3,
             result_meta = COALESCE(result_meta, '{}'::jsonb) || $5::jsonb
         WHERE id = $4 AND status IN ('pending', 'running')`,
        [
          currentCategory,
          completed,
          total,
          scanId,
          JSON.stringify({ partialFindings }),
        ],
      )
      .catch(() => {});
  };

  /** Write now if the interval has elapsed, otherwise arm a trailing flush. */
  const schedule = () => {
    dirty = true;
    if (timer) return;
    const wait = PROGRESS_FLUSH_INTERVAL_MS - (Date.now() - lastWriteAt);
    if (wait <= 0) {
      write();
      return;
    }
    timer = setTimeout(() => {
      timer = null;
      if (dirty) write();
    }, wait);
    // A progress timer must never be the reason the process stays alive.
    timer.unref?.();
  };

  const onProgress: ScanProgressHook = (category, phase, snapshot) => {
    if (phase === "start") {
      if (isCancelled(scanId)) throw new ScanCancelledError();
      currentCategory = category;
      schedule();
      return;
    }
    completed++;
    // Findings this category turned up, accumulated so a polling client can
    // show the scan producing something instead of a bar and nothing else.
    // Capped: the poll runs every 2 seconds and this rides along on a row
    // that is already the widest in the schema.
    if (snapshot?.newFindings?.length) {
      for (const f of snapshot.newFindings) {
        if (partialFindings.length >= MAX_PARTIAL_FINDINGS) break;
        partialFindings.push({ severity: f.severity, title: f.title });
      }
    }
    schedule();
  };

  return {
    onProgress,
    setTotal: (t: number) => {
      total = t;
    },
    flush: () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (dirty) write();
    },
  };
}

/**
 * Start the watchdog for a scan job. If the job has not reached a terminal
 * state within `timeoutMs`, this marks it `failed` (kind `timeout`) with
 * `reason`. The `WHERE status IN ('pending','running')` guard means a scan
 * that finishes (successfully or not) just before the timer fires is left
 * alone: the real completion always wins the race.
 *
 * A watchdog that fires is an engine failure, and it used to leave no trace.
 * The quiet finalize only logged when its own UPDATE rejected, and the job's
 * later cancellation wrote nothing, so a scan that hit its ceiling had no
 * row in the error log and no record of where it was stuck. It now logs once,
 * and only when it really flipped the row, with the category the scan was in
 * (which the row keeps as `result_meta.timedOutIn`).
 *
 * `onTimeout` runs synchronously when the timer fires, before anything is
 * written. The job uses it to know its own cancellation came from the
 * watchdog, so its catch records `timeout` instead of racing the watchdog's
 * write with a `cancelled` of its own.
 *
 * The caller must `clearTimeout` the returned handle once the job settles,
 * or the timer (and the closure holding `scanId`/`reason`) leaks for the
 * full `timeoutMs` on every scan.
 */
export function startWatchdog(
  scanId: number,
  timeoutMs: number,
  reason: string,
  onTimeout?: () => void,
): NodeJS.Timeout {
  return setTimeout(() => {
    onTimeout?.();
    // Abort the work BEFORE flipping the row. Marking the row `failed`
    // immediately returns the concurrency slot (the limiter counts rows
    // `WHERE status IN ('pending','running')`), so without this the scan the
    // watchdog just declared dead kept issuing outbound requests against the
    // target with its slot already handed to someone else. requestCancel
    // aborts the AbortController the job holds via getCancelSignal, so it
    // goes first and the abort is in flight before the slot is released.
    // ref: AUDIT-012#abuse-06
    requestCancel(scanId);
    // Never an unguarded rejection, and this is the site that most needs it:
    // the watchdog fires precisely when a scan is stuck, which is
    // disproportionately because the DB is already unhealthy, the moment the
    // write is most likely to reject. A bare rejection here would surface
    // from a timer with no handler above it and, on Node's default,
    // terminate the whole persistent process.
    void recordScanFailure(scanId, reason, "timeout").then(
      (failed) => {
        if (!failed) return;
        logError(
          "scan",
          "scan ran past its time limit and was stopped",
          undefined,
          {
            scanId,
            userId: failed.userId,
            source: failed.source,
            budgetSeconds: Math.round(timeoutMs / 1000),
            currentCategory: failed.timedOutIn,
            categoriesCompleted: failed.categoriesCompleted,
            categoriesTotal: failed.categoriesTotal,
          },
        );
      },
      (err) => logRecordFailure(scanId, reason, "timeout", err),
    );
  }, timeoutMs);
}

export interface ScanSuccessData {
  summary: Record<string, unknown>;
  findings: unknown[];
  duration: number;
  scannedAt: string;
  responseHeaders: Record<string, string>;
  /** Fields that don't have their own column: checksRun, dangerScore, etc. */
  resultMeta: Record<string, unknown>;
  /**
   * Set true by an authenticated crawl (lib/scanner/execute-crawl-scan.ts) to
   * record the non-secret fact that the crawl ran behind a login. Only the
   * boolean reaches this column -- never any credential material. Left
   * undefined by every other caller (single-URL scans), in which case the
   * COALESCE below leaves the column exactly as the tracker-row INSERT wrote
   * it (its false default).
   */
  authenticated?: boolean;
}

/**
 * Commit a scan's final result and flip it to `completed`. Only takes
 * effect if the row is still `pending`/`running` — a scan already marked
 * `failed` (watchdog timeout, cancellation) keeps that status even if the
 * underlying work eventually finishes and calls this. Returns whether the
 * write actually applied.
 *
 * `url` is never written here. It is the address the scan was requested with,
 * set once by the INSERT, and it is the key the regression diff, the
 * suppression lookups and the triage marks all match on. This used to
 * overwrite it with the page a same-host redirect landed on, so a target that
 * redirects (http to https, / to /en/, apex to www) never stored the URL the
 * next scan was looked up by, found no previous scan, and re-announced every
 * critical finding as new on every run. Where the fetch really ended up is
 * `result_meta.redirect`, which says so whenever the difference is worth a
 * warning.
 */
export async function finalizeScanSuccess(
  scanId: number,
  data: ScanSuccessData,
): Promise<boolean> {
  // Warm the promoted-rules cache BEFORE taking a pool connection. saveAutoTags
  // below runs on the transaction's client, but its first statement is
  // loadPromotedRules, which on a cache miss queries the module-level pool: a
  // SECOND connection asked for while this function still holds the first one
  // inside an open transaction. With CONFIG_DB_POOL_MAX = 10, ten scans
  // finalizing inside the same cache-miss window each hold a client and each
  // wait for an eleventh that cannot exist, so all ten stall until
  // connectionTimeoutMillis fires and are marked failed after their work was
  // already done. The misses are real rather than theoretical: the cache has a
  // 5-minute TTL and is invalidated on every admin promotion. Doing the load
  // here makes the call inside the transaction an ordinary cache hit.
  // Failure is non-fatal, exactly as it is inside saveAutoTags: a rejected
  // warm-up must not stop a finished scan from being committed.
  await loadPromotedRules().catch(() => {});

  // Every caller already redacts, and this is the one statement that writes
  // the column for a job scan, so it redacts again rather than trusting that.
  // A caller that forgot would otherwise store the target's Set-Cookie and
  // Authorization values for the whole retention window, and the host
  // reputation cache below would copy them on. Idempotent: a value already
  // replaced stays replaced.
  const responseHeaders = redactSensitiveResponseHeaders(data.responseHeaders);

  // The status-flip UPDATE and the auto-tags INSERT run on the same
  // client inside one transaction so they commit atomically -- see
  // saveAutoTags' own doc comment (lib/tags/auto-tags.ts) for the race
  // this closes: two separate autocommitted pool.query() calls left a
  // real window where a client polling GET /api/v3/scan/status/[id]
  // could observe status='completed' before the tags existed yet.
  const client = await pool.connect();
  let result: {
    rowCount: number | null;
    rows: {
      id: number;
      url: string;
      user_id: number;
      is_public: boolean;
      authenticated: boolean;
      source: string;
    }[];
  };
  // Populated inside the transaction below when saveAutoTags actually runs;
  // read afterward (outside the transaction) to decide whether to fire the
  // AI follow-up -- see that call's own comment.
  let savedTags: string[] = [];
  try {
    await client.query("BEGIN");
    result = await client.query<{
      id: number;
      url: string;
      user_id: number;
      is_public: boolean;
      authenticated: boolean;
      source: string;
    }>(
      `UPDATE scan_history
       SET status = 'completed',
           findings = $1,
           findings_count = $2,
           summary = $3,
           duration = $4,
           scanned_at = $5,
           response_headers = $6,
           -- Whole-value assignment, not a merge: this is also what clears
           -- the in-progress partialFindings the tracker above writes into
           -- this column, so a poll of a finished scan can never carry two
           -- lists. ref: AUDIT-014#scanui-02
           result_meta = $7,
           authenticated = COALESCE($9, authenticated),
           current_category = NULL,
           categories_completed = categories_total,
           error_message = NULL
       WHERE id = $8 AND status IN ('pending', 'running')
       RETURNING id, url, user_id, is_public, authenticated, source`,
      [
        JSON.stringify(data.findings),
        data.findings.length,
        JSON.stringify(data.summary),
        data.duration,
        data.scannedAt,
        JSON.stringify(responseHeaders),
        JSON.stringify(data.resultMeta),
        scanId,
        data.authenticated ?? null,
      ],
    );

    const appliedInTx = (result.rowCount ?? 0) > 0;
    const txUserId = result.rows[0]?.user_id;
    if (appliedInTx && txUserId) {
      // Auto tags (lib/tags/auto-tags.ts), unlike host_reputation below:
      // not gated on isPublic/url -- they're personal to the user's own
      // scan record, not the public reputation cache, so a private scan
      // still gets tagged. On a transactional client saveAutoTags runs its
      // INSERT under a savepoint and rolls back only to that on failure, so
      // a rejected tag write leaves the status flip above intact instead of
      // aborting the transaction it shares. Captured so the AI follow-up
      // below can decide whether it's worth firing, once this transaction
      // has actually committed -- see that call's own comment for why it
      // must not happen any earlier than that.
      savedTags = await saveAutoTags(
        scanId,
        txUserId,
        data.findings as Vulnerability[],
        client,
      );
    }

    // A COMMIT on a transaction an earlier statement aborted does not reject:
    // Postgres answers it with ROLLBACK and node-postgres resolves. Reading
    // the command is the only way to know the completion was thrown away.
    // Throwing sends the job to its own failure path, which records the scan
    // as failed; returning true here reported a success the row never got,
    // and the scan sat at running until the stale sweep closed it.
    const commit = await client.query("COMMIT");
    if (commit?.command === "ROLLBACK") {
      throw new Error(
        "The scan finished, but the database rolled back its results instead of saving them.",
      );
    }
  } catch (err) {
    await client.query("ROLLBACK").catch(() => {});
    throw err;
  } finally {
    client.release();
  }

  clearCancel(scanId);
  const applied = (result.rowCount ?? 0) > 0;

  // AI tag suggestion (lib/tags/auto-tags.ts's maybeSuggestAiTag), the
  // other half of the layered auto-tag design -- fired here, deliberately
  // OUTSIDE the try block above and only after `await client.query("COMMIT")`
  // has already resolved: the scan's completed status and its deterministic
  // tags are both durably committed and visible to a polling client before
  // this ever runs. Fire-and-forget (never awaited) and itself a no-op
  // unless savedTags is exactly ["Needs Hardening"], so this never delays
  // or risks the response finalizeScanSuccess's own callers return.
  // Never for an API key scan: a CI run did not ask for AI.
  const txUserIdForAi = result.rows[0]?.user_id;
  if (
    applied &&
    txUserIdForAi &&
    savedTags.length > 0 &&
    result.rows[0]?.source !== "api"
  ) {
    void maybeSuggestAiTag(
      scanId,
      txUserIdForAi,
      savedTags,
      data.findings as Vulnerability[],
    );
  }

  // Host-level reputation cache for the browser extension's popup and the
  // public /host/[hostname] page. Covers both single-URL scans
  // (lib/scanner/execute-scan.ts) and crawl scans
  // (lib/scanner/execute-crawl-scan.ts), the two callers of this function,
  // regardless of whether the scan was run from the web app or via API key.
  // Skipped entirely for a scan the owner asked to keep private -- see
  // scan_history.is_public in instrumentation.ts. Fire-and-forget: never
  // blocks or fails the scan itself.
  //
  // Also skipped for a scan a person narrowed: categories picked by hand, or
  // a target type they chose. Either sets findings aside, and anyone can scan
  // any host as 'dns-only', so the host's public verdict would be whatever
  // the last account to narrow it wanted (wholeScanSql in
  // lib/shared/publishable-scan-sql.ts is the same rule for the readers). A
  // type the classifier detected with high confidence still writes it.
  const url = result.rows[0]?.url;
  const isPublic = result.rows[0]?.is_public !== false;
  const meta = data.resultMeta;
  const narrowed =
    "scanners" in meta ||
    (meta.target as ScanTarget | undefined)?.source === "user";
  if (applied && url && isPublic && !narrowed) {
    void upsertHostReputation({
      url,
      findings: data.findings as Vulnerability[],
      summary: data.summary as Partial<{
        critical: number;
        high: number;
        medium: number;
        low: number;
        info: number;
      }>,
      responseHeaders,
      scanId,
      scannedAt: data.scannedAt,
      resultMeta: data.resultMeta,
      authenticated: result.rows[0]?.authenticated ?? false,
    });
  }

  return applied;
}

/** Cap on how much of an error message is stored, matching other free-text columns. */
const MAX_ERROR_MESSAGE_LENGTH = 2000;

/** What the failure write read back off the row it just closed. */
export interface FailedScanDetail {
  userId: number | null;
  source: string | null;
  categoriesCompleted: number | null;
  categoriesTotal: number | null;
  /** The category a `timeout` scan was in, or null (any other kind, or none yet). */
  timedOutIn: string | null;
}

/**
 * Mark a scan `failed` with a real reason, and report what it closed. Null
 * means the row was already terminal (or does not exist), so nothing was
 * written. Only takes effect while the row is `pending`/`running`, same
 * guard and reasoning as `finalizeScanSuccess`.
 *
 * `scanned_at` is stamped here. It is the finish time every list and the
 * admin queue window sort and filter on, and a failure used to leave it at the
 * INSERT default, so a failed scan was dated from when it was queued and its
 * `scanned_at - started_at` came out zero or negative.
 *
 * A `timeout` keeps the category it was stuck in as `result_meta.timedOutIn`
 * before the live column is cleared: that one field says where the scan hung,
 * and nulling `current_category` erased it. The column's old value is read in
 * the same statement, so there is no second round trip on a database that is
 * likely to be struggling.
 *
 * Duration is counted from `started_at` only for a row that was `running`. A
 * row still `pending` never ran: its `started_at` is when it was queued (a
 * bulk batch reserves every row up front), so the same arithmetic recorded the
 * queue wait, and History showed a scan that never started as having taken
 * half an hour. In the SET list `status` is still the old value, which is what
 * makes the CASE read the state the row was closed from.
 */
export async function recordScanFailure(
  scanId: number,
  reason: string,
  kind: FailureKind = "internal",
): Promise<FailedScanDetail | null> {
  const result = await pool.query<{
    user_id: number | null;
    source: string | null;
    categories_completed: number | null;
    categories_total: number | null;
    timed_out_in: string | null;
  }>(
    `UPDATE scan_history
     SET status = 'failed',
         error_message = $1,
         failure_kind = $3::text,
         scanned_at = NOW(),
         result_meta = (COALESCE(result_meta, '{}'::jsonb) - 'partialFindings')
           || CASE
                WHEN $3::text = 'timeout' AND current_category IS NOT NULL
                THEN jsonb_build_object('timedOutIn', current_category)
                ELSE '{}'::jsonb
              END,
         current_category = NULL,
         duration = CASE
           WHEN status = 'running' THEN COALESCE(
             (EXTRACT(EPOCH FROM (NOW() - started_at)) * 1000)::INTEGER,
             duration
           )
           ELSE 0
         END
     WHERE id = $2 AND status IN ('pending', 'running')
     RETURNING id, user_id, source, categories_completed, categories_total,
               result_meta->>'timedOutIn' AS timed_out_in`,
    [reason.slice(0, MAX_ERROR_MESSAGE_LENGTH), scanId, kind],
  );
  // Deliberately does NOT clearCancel. This write is how a cancel and the
  // watchdog record themselves, and both call requestCancel so the job
  // stops on its own. Clearing here forgot that flag microseconds after it was
  // set: isCancelled() went back to false, the job's next progress event did
  // not throw, and the work ran to completion with only its result blocked by
  // the status guard above. A crawl cancelled five seconds in kept fetching
  // for another thirty and saved 250 page rows. The running job clears its own
  // flag when it stops (see executeScan / executeCrawlScan), and
  // CANCEL_FLAG_TTL_MS covers a cancel with no job left to stop.
  if ((result.rowCount ?? 0) === 0) return null;
  const row = result.rows[0];
  return {
    userId: row?.user_id ?? null,
    source: row?.source ?? null,
    categoriesCompleted: row?.categories_completed ?? null,
    categoriesTotal: row?.categories_total ?? null,
    timedOutIn: row?.timed_out_in ?? null,
  };
}

/**
 * Mark a scan `failed` with a real reason. Returns whether the write
 * actually applied.
 *
 * `kind` says WHY (see lib/scanner/failure-kinds.ts). It defaults to
 * `internal` because that is what every caller meant before the column
 * existed; a caller that knows better (a cancel, a refused quota, a target
 * that was down) passes it, so health views stop counting those as engine
 * failures.
 */
export async function finalizeScanFailure(
  scanId: number,
  reason: string,
  kind: FailureKind = "internal",
): Promise<boolean> {
  return (await recordScanFailure(scanId, reason, kind)) !== null;
}

/**
 * finalizeScanFailure where the caller cannot afford to throw.
 *
 * Seven call sites wrote `.catch(() => {})` and none of them logged. Not
 * throwing is correct at every one: the watchdog's is a timer callback with no
 * handler above it, so a bare rejection would terminate the whole persistent
 * process, and the route-level ones are already inside the handler for the
 * error they are recording. Not LOGGING is not correct, and it is the same
 * mistake seven times.
 *
 * What it costs: this UPDATE is most likely to fail exactly when the database
 * is unhealthy, which is also when a scan is most likely to be stuck, so the
 * outcome was a row left `pending`/`running` with no trace anywhere of why the
 * failure-recording itself failed. The stale-scan sweep eventually notices and
 * alerts an admin, but it can only say "this scan is stale", not "the write
 * that would have marked it failed was rejected, here is the error".
 *
 * It logs through logError (an error, not a swallow) because
 * lib/database/error-log-capture.ts persists console.error into
 * system_error_logs with its redaction pass, so this reaches the admin error
 * log the operator is already reading.
 */
export function finalizeScanFailureQuietly(
  scanId: number,
  reason: string,
  kind: FailureKind = "internal",
): Promise<void> {
  return finalizeScanFailure(scanId, reason, kind).then(
    () => {},
    (err) => logRecordFailure(scanId, reason, kind, err),
  );
}

/** The failure write itself was rejected: the row is still open and nothing else says why. */
function logRecordFailure(
  scanId: number,
  reason: string,
  kind: FailureKind,
  err: unknown,
): void {
  logError("scan", `could not record a scan as failed (${reason})`, err, {
    scanId,
    failureKind: kind,
  });
}

/**
 * Flip a scan from `pending` to `running` and record when execution began.
 *
 * `started_at` is re-stamped here rather than left as the INSERT wrote it,
 * because a row no longer necessarily starts running the moment it is created:
 * a bulk batch (lib/scanner/execute-bulk-scan.ts) reserves every URL's row up
 * front and then runs them one at a time, so the tenth URL's row can sit
 * `pending` for minutes. finalizeScanFailure derives a failed scan's duration
 * from `started_at`, and the watchdog budget is about execution, not queueing,
 * so without this a queued scan that later failed reported its queue wait as
 * scan time. For a single scan the two timestamps are a few milliseconds
 * apart, so nothing else changes.
 *
 * Returns false when the UPDATE ran and found no pending row: the scan was
 * cancelled (or otherwise closed) while it waited, and the caller must not
 * start it. The in-memory cancel flag cannot say this on its own, because it
 * expires after CANCEL_FLAG_TTL_MS and a queued bulk row can wait longer, so
 * a cancelled row whose flag had lapsed was scanned in full anyway.
 *
 * A rejected UPDATE still resolves, to true. Nothing is known about the row
 * then, and refusing to run would leave it pending for the stale sweep to
 * find half an hour later; running keeps what this did before the return
 * value existed, and every terminal write is guarded on status, so a row
 * that really was cancelled keeps its cancellation. The failure is logged.
 */
export async function markScanRunning(scanId: number): Promise<boolean> {
  try {
    const result = await pool.query(
      `UPDATE scan_history
       SET status = 'running', started_at = NOW()
       WHERE id = $1 AND status = 'pending'`,
      [scanId],
    );
    return (result.rowCount ?? 0) > 0;
  } catch (err) {
    logError("scan", "could not mark a scan as running", err, { scanId });
    return true;
  }
}

/**
 * Floor for the stale-scan sweep's age guard. A scan cannot outlive its
 * watchdog by more than its own budget, so fifteen minutes is comfortably
 * past any real scan while still clearing an orphaned row on the next boot.
 */
const STALE_SCAN_MIN_GRACE_SECONDS = 15 * 60;

/**
 * How old a pending or running scan must be before the sweep may fail it.
 *
 * Twice the longest budget an admin has configured, so the in-process
 * watchdog always gets to fail its own scan first and this stays the safety
 * net it is documented as. The floor covers a deployment that has set every
 * budget very low.
 *
 * The bulk budget counts too, and did not. A bulk batch writes every row as
 * 'pending' at admission, stamped with that moment, and drains them one at a
 * time for up to BULK_SCAN_TIMEOUT_SECONDS. With only the single and crawl
 * budgets in the guard, an operator who raised the bulk budget had the rows
 * near the end of a long batch failed as "interrupted by a server restart"
 * while they were still legitimately queued.
 */
export async function staleScanGraceSeconds(): Promise<number> {
  const {
    SCAN_TIMEOUT_SECONDS: scanTimeoutSeconds,
    CRAWL_SCAN_TIMEOUT_SECONDS: crawlTimeoutSeconds,
    BULK_SCAN_TIMEOUT_SECONDS: bulkTimeoutSeconds,
  } = await getSettings([
    "SCAN_TIMEOUT_SECONDS",
    "CRAWL_SCAN_TIMEOUT_SECONDS",
    "BULK_SCAN_TIMEOUT_SECONDS",
  ] as const);
  return Math.max(
    STALE_SCAN_MIN_GRACE_SECONDS,
    Math.max(scanTimeoutSeconds, crawlTimeoutSeconds, bulkTimeoutSeconds) * 2,
  );
}

/** Who ran the sweep. It decides what the swept scans are told. */
export type StaleSweepTrigger = "boot" | "periodic" | "admin";

/** One scan the sweep closed, as much of it as an operator needs to find it. */
export interface SweptScan {
  id: number;
  user_id: number;
  url: string;
  source: string;
  /** The category it had last reported, from before the sweep cleared it. */
  current_category: string | null;
  started_at: string | null;
}

/**
 * Fail every scan_history row still `pending`/`running` that is older than
 * the grace window above, and hand back the rows it closed. Run once at boot
 * AND on a timer thereafter, both through lib/scanner/stale-scan-sweep.ts, and
 * on demand from the admin queue, as the counterpart to the in-memory
 * watchdog above: that watchdog dies with its process, so a scan whose
 * process was killed mid-run (a deploy, an OOM kill, a crash) had nothing
 * left to rescue it and stayed "running" forever on the owner's dashboard
 * until they manually noticed (AUDIT-010, production-readiness #2). Every
 * real completion path (finalizeScanSuccess/finalizeScanFailure) already
 * guards on `WHERE status IN ('pending', 'running')`, so this can never race
 * a scan that's genuinely still in-flight in the CURRENT process.
 *
 * It CAN race another process, though, which is why the sweep is bounded by
 * an age guard rather than taking every non-terminal row. "There is no
 * current process yet when this runs" is only true of a single instance.
 * instrumentation.ts takes a boot advisory lock precisely because two
 * instances can start at once, and a rolling deploy has a booting instance
 * overlapping a draining one: an unbounded sweep marks the draining
 * instance's live scans `failed`, and because finalizeScanSuccess guards on
 * `WHERE status IN ('pending','running')` the real completion then matches
 * nothing. The owner is told their scan was interrupted by a restart, and
 * the results it actually produced are dropped.
 *
 * The trigger picks the reason, because only the boot sweep can honestly say a
 * restart happened. The timer and the admin button close a scan in a process
 * that was up the whole time, and telling that owner "a server restart" sent
 * them looking for an outage that never occurred. The rows come back instead
 * of a count so the log and the alert can name them: a count says THAT scans
 * went stale, the ids say which, and an operator has to start from one.
 */
export async function sweepStaleScans(
  trigger: StaleSweepTrigger,
): Promise<SweptScan[]> {
  const graceSeconds = await staleScanGraceSeconds();
  const outcome =
    trigger === "boot"
      ? { kind: "interrupted" as const, message: SCAN_INTERRUPTED_MESSAGE }
      : { kind: "stale" as const, message: SCAN_STALE_MESSAGE };
  // The old current_category is read in the CTE because RETURNING on the
  // UPDATE would show the NULL it just wrote. FOR UPDATE makes two sweeps that
  // overlap (two instances booting together) queue on the same rows instead of
  // both reporting them.
  const result = await pool.query<SweptScan>(
    `WITH stale AS (
       SELECT id, current_category
         FROM scan_history
        WHERE status IN ('pending', 'running')
          AND COALESCE(started_at, scanned_at, TIMESTAMP 'epoch')
                < NOW() - ($1 || ' seconds')::interval
          FOR UPDATE
     )
     UPDATE scan_history AS sh
        SET status = 'failed',
            error_message = $2,
            failure_kind = $3::text,
            scanned_at = NOW(),
            current_category = NULL,
            -- A pending row never ran; see recordScanFailure.
            duration = CASE
              WHEN sh.status = 'running' THEN COALESCE(
                (EXTRACT(EPOCH FROM (NOW() - sh.started_at)) * 1000)::INTEGER,
                sh.duration
              )
              ELSE 0
            END
       FROM stale
      WHERE sh.id = stale.id
        AND sh.status IN ('pending', 'running')
     RETURNING sh.id, sh.user_id, sh.url, sh.source, sh.started_at,
               stale.current_category`,
    [String(graceSeconds), outcome.message, outcome.kind],
  );
  return result.rows ?? [];
}
