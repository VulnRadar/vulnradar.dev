import { NextRequest, NextResponse } from "next/server";
import {
  burstLimitedResponse,
  concurrentScanLimitResponse,
  rateLimitedResponse,
  type ApiKeyRateLimitState,
} from "@/lib/api/rate-limit-response";
import type { PoolClient } from "pg";
import { getSession } from "@/lib/auth";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import {
  canMakeRequest,
  getDailyLimit,
  incrementDailyCountCapped,
  getRateLimitHeaders,
} from "@/lib/rate-limiting/daily-limits";
import { parseBearer } from "@/lib/api/bearer";
import { authenticateApiKey } from "@/lib/api/api-key-auth";
import {
  checkRateLimit as checkApiKeyRateLimit,
  peekRateLimit as peekApiKeyRateLimit,
} from "@/lib/api/api-keys";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import type { ErrorCode } from "@/lib/api/error-codes";
import { versioned } from "@/lib/api/v4/wrap";
import { apiVersionOf } from "@/lib/api/versions";
import {
  releaseBulkWaiting,
  reserveConcurrentScanBatch,
} from "@/lib/rate-limiting/concurrent-scans";
import {
  checkTargetScanLimit,
  targetScanLimitMessage,
} from "@/lib/rate-limiting/target-limits";
import { proveUrlTarget } from "@/lib/domains/target-proof";
import { getUserPlanLimits, planLimitMessage } from "@/lib/billing/plan-limits";
import {
  isBrowserExtensionRequest,
  resolveScanIsPublic,
} from "@/lib/scanner/scan-privacy";
import {
  resolveNewScanTeamIds,
  attachNewScanTeams,
} from "@/lib/teams/scan-teams";
import { getPlannedSyncCategories } from "@/lib/scanner/engine";
import { getPlannedAsyncBranches } from "@/lib/scanner/async-checks";
import {
  isRawIpv4,
  getProtocolType,
  normalizeUrl,
  SUPPORTED_PROTOCOLS,
} from "@/lib/scanner/execute-scan";
import { canonicalScanUrl } from "@/lib/scanner/scan-identity";
import {
  runBulkBatch,
  type BulkQueuedScan,
} from "@/lib/scanner/execute-bulk-scan";
import { finalizeScanFailureQuietly } from "@/lib/scanner/scan-jobs";
import {
  API_KEY_LIMIT_MESSAGE,
  DAILY_LIMIT_MESSAGE,
} from "@/lib/scanner/failure-messages";
import { DEFAULT_SCAN_NOTE } from "@/lib/config/constants";
import { logError } from "@/lib/logging/log";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { getSetting, getSettings } from "@/lib/config/runtime-config";
import { validateScanTarget } from "@/lib/scanner/safe-fetch";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import {
  accessRefusalFields,
  canSeeAccessRule,
  type AccessRefusalCode,
} from "@/lib/scanner/access-refusal";
import { scanningPausedResponse } from "@/lib/admin/service-state";

/** One entry in the batch response: either a queued scan or a refusal. */
type BulkResultEntry =
  | {
      url: string;
      success: true;
      scanId: number;
      publicId: string;
      status: "queued";
    }
  | {
      url: string;
      success: false;
      error: string;
      // Added so a client can tell a retryable refusal from a permanent one
      // without matching the sentence.
      code: ErrorCode;
      details?: string;
      reasonCode?: AccessRefusalCode;
      rule?: ReturnType<typeof accessRefusalFields>["rule"];
    };

/**
 * The 429 for a spent daily scan quota. rateLimitedResponse supplies the five
 * X-RateLimit-* headers, Retry-After and the quota numbers in the body;
 * `statusCode` is added back because it is the key the dashboard and v3
 * clients branch on to offer an upgrade, and v3 bodies only gain keys.
 */
async function dailyLimitResponse(
  quota: ApiKeyRateLimitState,
): Promise<NextResponse> {
  const base = rateLimitedResponse(quota, DAILY_LIMIT_MESSAGE, {
    code: "DAILY_LIMIT",
  });
  return NextResponse.json(
    { ...(await base.json()), statusCode: "DAILY_LIMIT" },
    { status: base.status, headers: base.headers },
  );
}

/**
 * SSRF and access-rule gates for one URL in the batch. Runs BEFORE the URL is
 * charged a daily scan and before its row is reserved: these two checks used
 * to run after the quota had already been consumed, so a batch of
 * internal/blacklisted hosts burned one scan from the account's allowance per
 * URL for work that never ran, with no refund path. POST /api/v3/scan
 * documents and enforces the same ordering.
 *
 * Returns null when the URL is fine, or the result row to push otherwise.
 */
async function validateBulkTarget(
  url: string,
  // perf: the operator blocklist is keyed on the host, and a bulk batch is
  // usually many paths on a handful of hosts, so the same two queries were
  // re-run per URL for an answer that cannot differ within one request. The
  // cache is created per request and thrown away with it, so a rule an admin
  // adds mid-batch applies from the next request, exactly as before for any
  // host this batch had not already looked up (AUDIT-012#perf-18).
  // validateScanTarget is deliberately NOT cached: it resolves DNS, and
  // re-resolving per URL is part of how the SSRF guard stays honest.
  accessRuleCache?: Map<string, Awaited<ReturnType<typeof checkAccessRules>>>,
  // Asked only once a target is refused, and once per request.
  seesRule: () => Promise<boolean> = async () => false,
): Promise<BulkResultEntry | null> {
  const safetyCheck = await validateScanTarget(url, {
    schemes: SUPPORTED_PROTOCOLS,
  });
  if (!safetyCheck.safe) {
    return {
      url,
      success: false,
      error: safetyCheck.reason || "URL blocked for security reasons",
      code: "BLOCKED",
    };
  }

  let host: string | null = null;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    host = null;
  }

  const cached = host ? accessRuleCache?.get(host) : undefined;
  const accessCheck = cached ?? (await checkAccessRules(url));
  if (host && !cached) accessRuleCache?.set(host, accessCheck);

  if (!accessCheck.allowed) {
    const { statusCode, ...refusal } = accessRefusalFields(
      accessCheck,
      await seesRule(),
    );
    return { url, success: false, code: "BLOCKED", ...refusal };
  }

  return null;
}

async function createBulkScan(request: NextRequest): Promise<NextResponse> {
  // PAUSE_SCANNING (and MAINTENANCE_MODE, which implies it) before the
  // feature flag: "scanning is paused" is the more accurate answer when both
  // apply, and a bulk submission is N scans, not one.
  const paused = await scanningPausedResponse();
  if (paused) return paused;

  if (!(await getSetting("FEATURE_BULK_SCANS"))) {
    return NextResponse.json(
      { error: "Bulk scanning is disabled on this deployment." },
      { status: 403 },
    );
  }

  // Auth: check API key first (Bearer token), then fall back to session cookie
  let apiKeyId: number | null = null;
  let apiKeyDailyLimit: number | null = null;
  let isApiKeyAuth = false;
  let authedUserId: number | null = null;

  if (parseBearer(request.headers.get("authorization")) !== null) {
    // Validity, the Terms gate and scan:write, in the one shared order.
    const keyAuth = await authenticateApiKey(request, {
      scope: API_KEY_SCOPES.SCAN_WRITE,
    });
    if (!keyAuth.ok) return keyAuth.response;
    const keyData = keyAuth.auth;

    // Early-rejection check: if the key is already exhausted, bail now
    // without consuming a slot. This is a READ-ONLY peek (peekApiKeyRateLimit)
    // -- the actual per-URL billing is the atomic checkApiKeyRateLimit in the
    // admission loop below, so each URL consumes one slot (a 100-URL bulk call
    // costs 100, not 1). Using the incrementing checkRateLimit here would have
    // burned a phantom slot the request never used, making a bulk of N cost
    // N+1.
    const earlyCheck = await peekApiKeyRateLimit(
      keyData.keyId,
      keyData.dailyLimit,
    );

    if (!earlyCheck.allowed) {
      return rateLimitedResponse(earlyCheck);
    }

    apiKeyId = keyData.keyId;
    apiKeyDailyLimit = keyData.dailyLimit;
    isApiKeyAuth = true;
    authedUserId = keyData.userId;
  } else {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        {
          error:
            "Unauthorized. Provide an API key via Authorization: Bearer <key> header, or sign in.",
        },
        { status: 401 },
      );
    }
    authedUserId = session.userId;
  }

  // The burst limiter, for both kinds of caller and before the body is read.
  // It used to apply to sessions only, so a key could submit batch after
  // batch with nothing between them but its daily budget, and it ran after
  // nothing that cost anything only by accident of order: every rejected URL
  // further down still costs a DNS resolution in the SSRF guard. Keyed on the
  // account, so a key and the dashboard share one budget.
  const burst = await checkRateLimit({
    key: `bulkscan:${authedUserId}`,
    ...RATE_LIMITS.bulkScan,
  });
  if (!burst.allowed) {
    return burstLimitedResponse(
      burst,
      `Bulk scan rate limit reached. Try again in ${Math.ceil(burst.retryAfterSeconds / 60)} minute(s).`,
      { statusCode: "BULK_RATE_LIMIT", code: "BULK_RATE_LIMIT" },
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { urls, isPublic, teamId, teamIds } = parsed.data;

  if (!Array.isArray(urls) || urls.length === 0) {
    return NextResponse.json(
      { error: "Provide an array of URLs." },
      { status: 400 },
    );
  }
  const { MAX_URL_LENGTH, MAX_URLS_BULK } = await getSettings([
    "MAX_URL_LENGTH",
    "MAX_URLS_BULK",
  ] as const);

  // scanner: per-URL length cap shared with scan/route.ts. Without
  // this, a 50 MB URL string slips through and hits DB + DNS.
  for (const u of urls) {
    if (typeof u !== "string") {
      return NextResponse.json(
        { error: "Each entry must be a string URL." },
        { status: 400 },
      );
    }
    if (u.length > MAX_URL_LENGTH) {
      return NextResponse.json(
        {
          error: `URL exceeds maximum length of ${MAX_URL_LENGTH} characters.`,
        },
        { status: 400 },
      );
    }
  }
  // scanner: enforce the configured MAX_URLS_BULK (default 100)
  // instead of the hardcoded 10. Self-hosters configuring
  // MAX_URLS_BULK get the cap they expect.
  if (urls.length > MAX_URLS_BULK) {
    return NextResponse.json(
      {
        error: `Maximum ${MAX_URLS_BULK} URLs per bulk scan.`,
      },
      { status: 400 },
    );
  }

  // billing: per-plan bulk-scan URL cap, tighter (or looser, up to
  // MAX_URLS_BULK above) than the flat deployment-wide ceiling. null means
  // billing is off (unlimited here too) -- a staff caller now resolves to
  // the Pro Supporter plan's real bulkScanUrls cap, not null. This is
  // a batch-size check ("how many URLs in this one submission"), not a
  // "how many of this resource do you already have" check, so it uses the
  // same `> cap` comparison as the MAX_URLS_BULK check just above --
  // withinPlanLimit()'s `current < limit` is right for the latter (you need
  // room for one more before creating it) but wrong here: a cap of exactly
  // N must accept a submission of exactly N URLs, the same way
  // MAX_URLS_BULK does.
  const bulkScanPlanLimits = await getUserPlanLimits(authedUserId!);
  if (
    bulkScanPlanLimits &&
    bulkScanPlanLimits.bulkScanUrls !== -1 &&
    urls.length > bulkScanPlanLimits.bulkScanUrls
  ) {
    return NextResponse.json(
      {
        error: planLimitMessage(
          "URLs per bulk scan",
          bulkScanPlanLimits.bulkScanUrls,
        ),
      },
      { status: 400 },
    );
  }

  // SUPPORTED_PROTOCOLS is imported, not redeclared. This file used to carry
  // its own six-entry copy while lib/scanner/execute-scan.ts accepted fifteen,
  // and the mismatch was silent in the worst way: a target whose protocol was
  // in the canonical list but not the local one was dropped by the `continue`
  // below without ever appearing in the response. The same URL sent one at a
  // time to POST /scan was accepted. So a batch containing an smtp://,
  // imap://, pop3://, ssh://, sftp:// or mongodb:// target quietly came back
  // short, and nothing told the caller which entries went missing or why.
  const validUrls: string[] = [];
  // The entries typed as a bare IP. The canonical URL has a scheme, so asking
  // it later always said no and a batch ran the page checks POST /scan skips.
  const rawIpUrls = new Set<string>();
  const unscannable: string[] = [];
  for (const u of urls) {
    try {
      // normalizeUrl first, as POST /scan does: a bare "example.com" is a
      // URL the scan form accepts, and new URL() alone refused it here, so
      // the same entry that scans one at a time was dropped from a batch.
      const parsed = new URL(normalizeUrl(u));
      if (!SUPPORTED_PROTOCOLS.includes(parsed.protocol)) {
        unscannable.push(u);
        continue;
      }
      // Stored in the canonical form POST /scan, crawl and authenticated
      // store, so a site scanned in a batch shares one history, one baseline
      // and one set of finding ids with the same site scanned on its own.
      const canonical = canonicalScanUrl(parsed.href) ?? parsed.href;
      validUrls.push(canonical);
      if (isRawIpv4(u)) rawIpUrls.add(canonical);
    } catch {
      unscannable.push(u);
    }
  }

  if (validUrls.length === 0) {
    return NextResponse.json(
      { error: "No valid URLs provided." },
      { status: 400 },
    );
  }

  // Check daily quota (dailyScans): each URL in the bulk scan counts as 1
  // scan, regardless of auth method. API-key callers used to skip this
  // entirely, bounded only by apiRequestsPerDay below (a different, much
  // broader "total API calls" limit -- unlimited on Elite), which meant an
  // API key had no dailyScans cap on bulk-triggered scans at all. This is
  // a fast-path upper-bound estimate only; the real, race-safe enforcement
  // is the atomic incrementDailyCountCapped call in the admission loop below.
  const quotaCheck = await canMakeRequest(authedUserId!);
  if (!quotaCheck.allowed) {
    // statusCode, not just a message: this route answers 429 for three
    // different things (burst rate limit, concurrency, daily quota) and only
    // this one has an upgrade to offer. The dashboard used to tell them apart
    // by matching the error text, which is exactly the kind of coupling that
    // breaks the next time the copy is edited.
    return dailyLimitResponse(quotaCheck);
  }

  // How many URLs can we actually run given remaining quota?
  const remaining =
    quotaCheck.limit === -1
      ? validUrls.length
      : Math.min(validUrls.length, quotaCheck.remaining);
  const urlsToScan = validUrls.slice(0, remaining);
  const skippedUrls = validUrls.slice(remaining);

  // One privacy flag for the whole batch (a bulk scan has no per-URL privacy
  // UI). Resolved HERE, after validation and quota gating, so an invalid or
  // rejected request never triggers the account-setting DB lookup. An explicit
  // boolean wins; when the field is absent we fall back to the account's
  // scans_private_by_default via resolveScanIsPublic -- the same resolver the
  // single-scan/crawl/scheduled paths use. Previously this defaulted to public
  // regardless of that setting, so an API bulk call from a "private by default"
  // account published every URL's findings to the public host pages.
  const requestedIsPublic = await resolveScanIsPublic(
    authedUserId!,
    typeof isPublic === "boolean" ? isPublic : undefined,
    {
      privateUnlessAsked: isBrowserExtensionRequest(
        request.headers,
        isApiKeyAuth,
      ),
    },
  );

  // One team assignment for the whole batch, same shape as the privacy flag
  // above. Omitted means personal scans, which is what every bulk scan was
  // before: the INSERT never wrote the column, so a team could never see a
  // batch a member ran for it. `teamIds` shares the batch with several teams
  // at once; `teamId` is the original single-team form.
  const teamAssignment = await resolveNewScanTeamIds(authedUserId!, {
    teamId,
    teamIds,
  });
  if (!teamAssignment.ok) {
    return NextResponse.json({ error: teamAssignment.error }, { status: 400 });
  }

  // v3 drops an entry it cannot scan without a word, as 3.9.1 did; v4 says
  // which ones and why, so `submitted` always equals the rows returned.
  const results: BulkResultEntry[] =
    apiVersionOf(request) === "v4"
      ? unscannable.map((url) => ({
          url,
          success: false,
          error: "Not a URL this scanner can scan.",
          code: "INVALID_REQUEST",
        }))
      : [];

  // Target gates run for every URL BEFORE anything is charged or reserved, so
  // a rejected target costs the caller nothing (see validateBulkTarget).
  const accessRuleCache = new Map<
    string,
    Awaited<ReturnType<typeof checkAccessRules>>
  >();
  const admissible: {
    url: string;
    protocolType: ReturnType<typeof getProtocolType>;
    isRawIpTarget: boolean;
    categoriesTotal: number;
  }[] = [];
  // Server-proof answers, cached per host for this request. Only consulted
  // when a URL's target bucket is already exhausted, and a batch is usually
  // many paths on a handful of hosts, so this is a few proofs rather than one
  // per URL.
  const ownershipCache = new Map<string, boolean>();
  let seesRule: Promise<boolean> | undefined;
  for (const scanUrl of urlsToScan) {
    const targetRejection = await validateBulkTarget(
      scanUrl,
      accessRuleCache,
      () => (seesRule ??= canSeeAccessRule()),
    );
    if (targetRejection) {
      results.push(targetRejection);
      continue;
    }
    // Per-target volume, shared across all accounts. Counted once per URL,
    // which is the right granularity: a 100-URL batch really is 100 scans
    // aimed at whatever domains those URLs name. A verified owner of the
    // domain is exempt. ref: AUDIT-012#abuse-05
    const targetLimit = await checkTargetScanLimit(scanUrl, authedUserId!);
    if (!targetLimit.allowed) {
      // The server proof, not only the zone (see POST /scan), and so per host:
      // two names in one zone can point at two different servers.
      const host = new URL(scanUrl).hostname;
      let ownsTarget = ownershipCache.get(host);
      if (ownsTarget === undefined) {
        ownsTarget = (await proveUrlTarget(scanUrl, authedUserId!)).ok;
        ownershipCache.set(host, ownsTarget);
      }
      if (!ownsTarget) {
        results.push({
          url: scanUrl,
          success: false,
          error: targetScanLimitMessage(targetLimit.rootDomain),
          code: "TARGET_RATE_LIMIT",
        });
        continue;
      }
    }
    const isRawIpTarget = rawIpUrls.has(scanUrl);
    // Progress denominator, computed from exactly what will run, never
    // estimated -- the same derivation POST /api/v3/scan does, so a bulk
    // scan's progress bar behaves identically to a single scan's.
    const categoriesTotal =
      (isRawIpTarget ? [] : getPlannedSyncCategories(null)).length +
      getPlannedAsyncBranches(scanUrl, null).length;
    admissible.push({
      url: scanUrl,
      protocolType: getProtocolType(scanUrl),
      isRawIpTarget,
      categoriesTotal,
    });
  }

  if (admissible.length === 0) {
    return NextResponse.json(
      buildResponseBody(urls.length, validUrls.length, results, skippedUrls),
    );
  }

  // Reserve the concurrency capacity and insert one 'pending' row per
  // admitted URL in a single locked transaction, the same way POST
  // /api/v3/scan reserves its one row. Every URL now has an id the caller can
  // poll on GET /api/v3/scan/status/[id] and a row that shows up in history
  // immediately, instead of appearing only once the whole batch had finished.
  let reservation: Awaited<ReturnType<typeof reserveConcurrentScanBatch>>;
  try {
    reservation = await reserveConcurrentScanBatch(
      authedUserId!,
      async (client: PoolClient) => {
        // One multi-row INSERT, not one per URL.
        //
        // This was a sequential loop running inside the transaction that holds
        // the concurrency reservation, so a batch paid one serialized round
        // trip per admitted URL - up to the bulk cap, which an admin can raise
        // to 1000 - while holding that lock. execute-crawl-scan.ts already
        // fixed exactly this shape for crawl pages (ref: AUDIT-012#perf-26);
        // the bulk admission loop never got the same treatment.
        //
        // The ids must come back in `admissible` order, because the loop
        // further down pairs reservation.scanIds[i] with admissible[i]. Two
        // things make that non-obvious: Postgres does not promise RETURNING
        // follows insertion order, and `admissible` is not deduplicated, so a
        // batch may legitimately contain the same URL twice.
        //
        // Keying by URL to a QUEUE of ids handles both. A URL submitted twice
        // gets two rows back and each index takes the next one; the rows are
        // identical apart from their id, so which of the two an index receives
        // does not matter, only that every index receives exactly one.
        const tuples: string[] = [];
        const params: unknown[] = [];
        for (const target of admissible) {
          const base = params.length;
          tuples.push(
            `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4}, 'pending', NOW(), $${base + 5}, $${base + 6}, $${base + 7})`,
          );
          params.push(
            authedUserId,
            target.url,
            isApiKeyAuth ? "api" : "web",
            DEFAULT_SCAN_NOTE,
            target.categoriesTotal,
            requestedIsPublic,
            teamAssignment.primaryTeamId,
          );
        }

        const inserted = await client.query<{ id: number; url: string }>(
          `INSERT INTO scan_history
             (user_id, url, source, notes, status, started_at, categories_total, is_public, team_id)
           VALUES ${tuples.join(", ")}
           RETURNING id, url`,
          params,
        );

        const idsByUrl = new Map<string, number[]>();
        for (const row of inserted.rows) {
          const queue = idsByUrl.get(row.url);
          if (queue) queue.push(row.id);
          else idsByUrl.set(row.url, [row.id]);
        }

        return admissible.map((target) => {
          const id = idsByUrl.get(target.url)?.shift();
          if (id === undefined) throw new Error("Insert returned no id");
          return id;
        });
      },
    );
  } catch (err) {
    logError("scan", "failed to create the bulk scan_history rows", err, {
      userId: authedUserId,
    });
    return NextResponse.json(
      { error: "Failed to start the scans. Please try again." },
      { status: 500 },
    );
  }

  if (!reservation.ok) {
    // Same body shape POST /api/v3/scan returns for the same condition, so an
    // API client keying on statusCode handles both identically, now with the
    // Retry-After every other 429 on this route sends.
    return concurrentScanLimitResponse(reservation.check.message);
  }

  // Every row of the batch carries the primary team from its INSERT; this
  // writes the rest of the set into scan_history_teams and is a no-op below
  // two teams.
  for (const scanId of reservation.scanIds) {
    await attachNewScanTeams(scanId, teamAssignment.teamIds);
  }

  // perf: resolve the plan's daily cap ONCE for the batch. The per-URL charge
  // below is still the same atomic capped increment, so the TOCTOU race it
  // closes stays closed; what is hoisted is only the plan lookup that used to
  // run inside it, which cost two or three queries per URL to return the same
  // number 100 times (AUDIT-012#perf-18).
  const batchDailyLimit = await getDailyLimit(authedUserId!);

  // Charge each reserved scan, in the same order the batch will run. Charging
  // AFTER the row exists mirrors POST /api/v3/scan (validate, reserve, then
  // charge): a request rejected by the concurrency gate above must not have
  // consumed any of the account's daily allowance, since there is no refund
  // path. A URL whose charge is refused has its row closed out as failed
  // rather than left 'pending', so it never holds a slot or shows as stuck.
  const queued: BulkQueuedScan[] = [];
  let lastApiKeyRateLimit: Awaited<
    ReturnType<typeof checkApiKeyRateLimit>
  > | null = null;
  for (let i = 0; i < admissible.length; i++) {
    const target = admissible[i];
    const scanId = reservation.scanIds[i];
    const publicId = reservation.publicIds[i];

    const dailyQuota = await incrementDailyCountCapped(
      authedUserId!,
      batchDailyLimit,
    );
    let refusal: string | null = dailyQuota.recorded
      ? null
      : DAILY_LIMIT_MESSAGE;

    if (
      !refusal &&
      isApiKeyAuth &&
      apiKeyId !== null &&
      typeof apiKeyDailyLimit === "number"
    ) {
      // Consume one rate-limit slot per URL scanned (prevents 100x
      // amplification where a single bulk call counted as only 1 slot
      // regardless of URL count).
      lastApiKeyRateLimit = await checkApiKeyRateLimit(
        apiKeyId,
        apiKeyDailyLimit,
      );
      if (!lastApiKeyRateLimit.allowed) {
        refusal = API_KEY_LIMIT_MESSAGE;
      }
    }

    if (refusal) {
      // This URL and every one after it: the limit that just refused this one
      // refuses the rest of the batch too, so close them all out at once
      // instead of issuing a doomed charge per remaining URL.
      const abandoned = reservation.scanIds.slice(i);
      // These rows never reach runBulkBatch, which is what releases a waiting
      // row, so release them here.
      releaseBulkWaiting(abandoned);
      // quota_refused: a limit turned these away before anything ran, which
      // is the system working, not the engine failing.
      await Promise.all(
        abandoned.map((id) =>
          finalizeScanFailureQuietly(id, refusal!, "quota_refused"),
        ),
      );
      for (let j = i; j < admissible.length; j++) {
        results.push({
          url: admissible[j].url,
          success: false,
          error: refusal,
          code:
            refusal === DAILY_LIMIT_MESSAGE
              ? "DAILY_LIMIT"
              : "API_QUOTA_EXCEEDED",
        });
      }
      break;
    }

    queued.push({
      scanId,
      url: target.url,
      normalizedUrl: target.url,
      protocolType: target.protocolType,
      isRawIpTarget: target.isRawIpTarget,
      categoriesTotal: target.categoriesTotal,
    });
    results.push({
      url: target.url,
      success: true,
      scanId,
      publicId,
      status: "queued",
    });
  }

  // Kick off the real work detached from this request's lifecycle, exactly as
  // POST /api/v3/scan does. This is what makes the endpoint usable from a
  // browser at all: a 10-URL batch used to hold the request open for minutes
  // while a proxy in front of the app cut the connection at 100s and the scans
  // kept running unobserved. ref: AUDIT-011#drift-06
  if (queued.length > 0) {
    const bulkScanTimeoutSeconds = await getSetting(
      "BULK_SCAN_TIMEOUT_SECONDS",
    );
    void runBulkBatch({
      scans: queued,
      authedUserId: authedUserId!,
      timeoutSeconds: bulkScanTimeoutSeconds,
      source: isApiKeyAuth ? "api" : "web",
    }).catch((err) => {
      logError("scan", "bulk batch dispatch failed", err, {
        userId: authedUserId,
        queued: queued.length,
      });
    });
  }

  const responseData = buildResponseBody(
    urls.length,
    validUrls.length,
    results,
    skippedUrls,
  );

  // Add rate limit headers using last per-URL check result (avoids consuming an extra slot)
  if (isApiKeyAuth && lastApiKeyRateLimit) {
    return NextResponse.json(responseData, {
      headers: {
        "X-RateLimit-Limit": String(lastApiKeyRateLimit.limit),
        "X-RateLimit-Remaining": String(lastApiKeyRateLimit.remaining),
        "X-RateLimit-Reset": lastApiKeyRateLimit.resetsAt,
      },
    });
  }
  if (isApiKeyAuth) {
    return NextResponse.json(responseData);
  }

  const finalQuota = await canMakeRequest(authedUserId!);
  return NextResponse.json(responseData, {
    headers: getRateLimitHeaders(finalQuota),
  });
}

export const POST = versioned(
  "scan.createBulk",
  withErrorHandling(createBulkScan),
);

/**
 * The batch response. `queued` replaces the old `successful` count: the
 * request now returns before any scan has run, so how many SUCCEEDED is not
 * knowable here. Each queued entry carries the scan id to poll on GET
 * /api/v3/scan/status/[id].
 *
 * `skippedUrls` are the URLs sliced off the front of the batch because the
 * account's remaining daily quota could not cover the whole submission. They
 * are appended last so they always sort after the URLs that were admitted.
 *
 * `total` counts the entries that parsed as a supported URL, which is what it
 * always counted; `submitted` is every entry the caller sent, so a client can
 * see how many were dropped as unparseable without diffing the lists.
 */
function buildResponseBody(
  submitted: number,
  total: number,
  results: BulkResultEntry[],
  skippedUrls: string[],
) {
  const allResults: BulkResultEntry[] = [
    ...results,
    ...skippedUrls.map((url): BulkResultEntry => ({
      url,
      success: false,
      error: DAILY_LIMIT_MESSAGE,
      code: "DAILY_LIMIT",
    })),
  ];
  return {
    submitted,
    total,
    queued: allResults.filter((r) => r.success).length,
    failed: allResults.filter((r) => !r.success).length,
    skipped: skippedUrls.length,
    results: allResults,
  };
}
