import { NextRequest, NextResponse } from "next/server";
import {
  burstLimitedResponse,
  concurrentScanLimitResponse,
  rateLimitedResponse,
} from "@/lib/api/rate-limit-response";
import { getPlannedSyncCategories } from "@/lib/scanner/engine";
import { getPlannedAsyncBranches } from "@/lib/scanner/async-checks";
import {
  executeScan,
  normalizeUrl,
  isRawIpv4,
  isValidUrl,
  SUPPORTED_PROTOCOLS,
  getProtocolType,
} from "@/lib/scanner/execute-scan";
import { getSession } from "@/lib/auth";
import { parseBearer } from "@/lib/api/bearer";
import { checkRateLimit } from "@/lib/api/api-keys";
import { authenticateApiKey, type ApiKeyAuth } from "@/lib/api/api-key-auth";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { buildQuotaBlock } from "@/lib/api/quota";
import { versioned } from "@/lib/api/v4/wrap";
import {
  checkRateLimit as checkGlobalRL,
  RATE_LIMITS,
} from "@/lib/rate-limiting/rate-limit";
import {
  canMakeRequest,
  incrementDailyCountCapped,
} from "@/lib/rate-limiting/daily-limits";
import type { Category } from "@/lib/scanner/types";
import { DEFAULT_SCAN_NOTE } from "@/lib/config/constants";
import { logError } from "@/lib/logging/log";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { DAILY_LIMIT_MESSAGE } from "@/lib/scanner/failure-messages";
import { getSetting } from "@/lib/config/runtime-config";
import {
  canonicalScanUrl,
  hasControlCharacters,
} from "@/lib/scanner/scan-identity";
import { validateScanTarget } from "@/lib/scanner/safe-fetch";
import { finalizeScanFailureQuietly } from "@/lib/scanner/scan-jobs";
import { isUrlOwnedByUser } from "@/lib/domains/scope";
import {
  proveUrlTarget,
  type TargetProofResult,
} from "@/lib/domains/target-proof";
import { requestsActiveProbing } from "@/lib/scanner/active-probe-catalog";
import { parseScannerSelection } from "@/lib/scanner/scanner-selection";
import { parseTargetTypeChoice } from "@/lib/scanner/target-type-choice";
import { apiVersionOf } from "@/lib/api/versions";
import { reserveConcurrentScanSlot } from "@/lib/rate-limiting/concurrent-scans";
import {
  checkTargetScanLimit,
  targetScanLimitMessage,
} from "@/lib/rate-limiting/target-limits";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import { accessRefusalBody } from "@/lib/scanner/access-refusal";
import {
  isBrowserExtensionRequest,
  resolveScanIsPublic,
} from "@/lib/scanner/scan-privacy";
import {
  resolveNewScanTeamIds,
  attachNewScanTeams,
} from "@/lib/teams/scan-teams";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { rateLimitedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { scanningPausedResponse } from "@/lib/admin/service-state";

const createScan = withErrorHandling(async (request: NextRequest) => {
  try {
    // PAUSE_SCANNING (and MAINTENANCE_MODE, which implies it). First thing in
    // the handler, ahead of auth, rate limiting and quota: a scan that is
    // going to be refused must not spend the caller's daily allowance on its
    // way to being refused.
    const paused = await scanningPausedResponse();
    if (paused) return paused;

    // Auth: check API key first (Bearer token), then fall back to session cookie
    const bearerToken = parseBearer(request.headers.get("authorization"));
    let apiKeyId: number | null = null;
    let isApiKeyAuth = false;
    let authedUserId: number | null = null;
    // The single quota row this request consumes (checkRateLimit both counts
    // AND inserts atomically). Captured from the gate below and reused for the
    // success-response headers -- calling checkRateLimit a second time there
    // would insert a SECOND usage row and charge every scan twice.
    let apiKeyRateLimit: Awaited<ReturnType<typeof checkRateLimit>> | null =
      null;
    let keyData: ApiKeyAuth | null = null;

    // A Bearer header decides the path, and a session cookie never rescues a
    // bad key: the key branch answers for itself or returns.
    if (bearerToken !== null) {
      // Key, Terms acceptance and scan:write, in that order, in one place.
      const keyAuth = await authenticateApiKey(request, {
        scope: API_KEY_SCOPES.SCAN_WRITE,
      });
      if (!keyAuth.ok) return keyAuth.response;
      keyData = keyAuth.auth;

      // Check rate limit (this is the ONE atomic count+insert for this
      // request; reused for the success headers below, never re-called).
      const rateLimit = await checkRateLimit(keyData.keyId, keyData.dailyLimit);
      apiKeyRateLimit = rateLimit;

      if (!rateLimit.allowed) {
        // Notify: this key just got rate-limited. Best-effort/fire-and-
        // forget, wrapped as a single async IIFE (not awaited) so that even
        // getClientIp/getUserAgent failing can never turn this 429 into a
        // 500. Once a day per key, the way the failed-login alert is
        // throttled: a client stuck in a retry loop is refused hundreds of
        // times, and an email per refusal left turning api_usage_alerts off
        // (and losing every other usage warning with it) as the only way to
        // make the inbox usable again.
        const limitedUserId = keyData.userId;
        const limitedKeyId = keyData.keyId;
        const limitedKeyName = keyData.keyName;
        (async () => {
          const alertWindow = await checkGlobalRL({
            key: `api-limit-alert:${limitedKeyId}`,
            maxAttempts: 1,
            windowSeconds: 86400,
          });
          if (!alertWindow.allowed) return;
          const rateLimitIp = await getClientIp();
          await sendNotificationEmail({
            userId: keyData.userId,
            userEmail: keyData.email,
            type: "api_usage_alerts",
            emailContent: await rateLimitedEmail(
              await resolveRecipientLocale({ userId: keyData.userId }),
              rateLimitIp,
              {
                ipAddress: rateLimitIp,
                userAgent: await getUserAgent(),
              },
              limitedKeyName,
            ),
          });
        })().catch((err) =>
          logError("scan", "failed to send the rate-limit notification", err, {
            userId: limitedUserId,
          }),
        );

        return rateLimitedResponse(rateLimit);
      }

      apiKeyId = keyData.keyId;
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

      // Rate limit web scans by user (burst protection)
      const rl = await checkGlobalRL({
        key: `scan:${session.userId}`,
        ...RATE_LIMITS.scan,
      });
      if (!rl.allowed) {
        return burstLimitedResponse(
          rl,
          "Scan rate limit reached. Please wait before scanning again.",
        );
      }
    }

    // Both branches above either return early or assign authedUserId; this
    // guard only exists so TypeScript (and executeScan's signature) can
    // treat it as a plain number from here on.
    if (!authedUserId) {
      return NextResponse.json(
        { error: "Unauthorized. Please sign in to scan." },
        { status: 401 },
      );
    }

    // Daily scan quota, based on subscription plan (dailyScans) -- distinct
    // from the API key's own dailyLimit/rate limit above (apiRequestsPerDay,
    // a broader "total API calls" throttle, not "scans triggered"). Applies
    // uniformly to both auth paths: this used to run only inside the
    // session-cookie branch, which meant an API-key caller's scan creation
    // was bounded only by apiRequestsPerDay -- unlimited on Elite
    // (apiRequestsPerDay: -1) even though dailyScans is a real, finite cap
    // (500) at every tier.
    // Read-only gate here; the counter is CHARGED only after validation, as
    // part of the slot reservation below (see incrementDailyCountCapped in
    // the reservation callback). Charging up front used to burn a scan from
    // the daily allowance for requests that were then rejected (concurrency
    // 429, an invalid/SSRF-blocked URL, an unverified domain) with no refund
    // path.
    const dailyQuota = await canMakeRequest(authedUserId);
    if (!dailyQuota.allowed) {
      return rateLimitedResponse(
        { ...dailyQuota, remaining: 0 },
        DAILY_LIMIT_MESSAGE,
        { code: "DAILY_LIMIT" },
      );
    }

    // Concurrent-scan capacity (VulnRadar runs as one persistent process with
    // no job queue, so every 'pending'/'running' scan shares its resources)
    // is enforced ONLY by reserveConcurrentScanSlot below, which counts and
    // inserts inside one advisory-locked transaction. The best-effort
    // check-then-act pre-check that used to sit here resolved the user's plan
    // and ran the same COUNT a second time on every single scan, two extra
    // round trips in front of the request purely to fail slightly earlier for
    // the rare caller who is already at capacity.

    // After the auth and quota gates on purpose: a caller with no valid
    // credentials is told so before anything is said about their body.
    const parsedBody = await readJsonObject(request);
    if (!parsedBody.ok) return parsedBody.response;
    const body = parsedBody.data;
    const { url, scanners, isPublic } = body;
    // Opt-in page screenshot (see ExecuteScanParams.captureScreenshot). Only
    // ever true when the caller explicitly asked for it; a screenshot spins
    // up a real, metered BrowserBase session, so it is never implied.
    const captureScreenshot = body.captureScreenshot === true;
    // Opt-in curated port/service sweep (see ExecuteScanParams.portScan).
    // Off unless explicitly requested. Port-scanning from a shared server is
    // abuse, so this is held to the SAME verified-domain-ownership gate active
    // probing uses, enforced below.
    const portScan = body.portScan === true;
    const scannerSelection = parseScannerSelection(scanners);
    if (!scannerSelection.ok) {
      return NextResponse.json(
        { error: scannerSelection.error },
        { status: 400 },
      );
    }
    const selectedScanners = scannerSelection.scanners;
    // v4 only: v3 is frozen, so an old client that happens to send the field
    // is never refused for it.
    const targetChoice = parseTargetTypeChoice(
      apiVersionOf(request) === "v4" ? body.targetType : undefined,
    );
    if (!targetChoice.ok) {
      return NextResponse.json({ error: targetChoice.error }, { status: 400 });
    }
    const chosenTargetType = targetChoice.targetType;

    if (!url || typeof url !== "string") {
      return NextResponse.json({ error: "URL is required" }, { status: 400 });
    }

    // api: enforce URL length cap at the API boundary. The
    // MAX_URL_LENGTH setting is enforced here so a 50 MB
    // URL string is rejected before any DNS resolution or DB write
    // occurs. See lib/config/config-values.ts.
    const maxUrlLength = await getSetting("MAX_URL_LENGTH");
    if (url.length > maxUrlLength) {
      return NextResponse.json(
        {
          error: `URL exceeds maximum length of ${maxUrlLength} characters.`,
        },
        { status: 400 },
      );
    }

    if (hasControlCharacters(url.trim())) {
      return NextResponse.json(
        { error: "The URL contains a control character." },
        { status: 400 },
      );
    }

    // The one identity this site is stored and scanned under, whichever entry
    // point sent it (lib/scanner/scan-identity.ts). Input it cannot read falls
    // through to the old normalization so the refusal below still names what
    // was sent.
    const normalizedUrl = canonicalScanUrl(url) ?? normalizeUrl(url);

    if (!isValidUrl(normalizedUrl)) {
      // Built from SUPPORTED_PROTOCOLS rather than written out. The hardcoded
      // version listed six of the fifteen this endpoint actually accepts, so
      // a caller refused for some other reason was told smtp:// and mongodb://
      // were unsupported when they are not, and the message could drift
      // further every time the list grew.
      return NextResponse.json(
        {
          error: `Invalid URL. Supported protocols: ${SUPPORTED_PROTOCOLS.map(
            (p) => `${p}//`,
          ).join(", ")}`,
        },
        { status: 400 },
      );
    }

    // Domain ownership: active-probes submits real exploit-attempt
    // payloads (SQLi/XSS/SSTI canaries, a live GraphQL introspection
    // query) to the target instead of only reading responses -- it must
    // never run against a URL the caller hasn't proven control over (see
    // lib/domains/scope.ts). This is a authorization gate, separate from
    // (and in addition to) the SSRF/access-rules safety checks below,
    // which apply regardless of which categories are requested.
    // A curated port sweep (portScan) is held to the exact same gate: it makes
    // this server a scan source against the target, so the caller must own the
    // domain. One ownership check covers both intrusive capabilities; the
    // ternary short-circuits so an ordinary scan (no active probes, no port
    // scan) never pays for the DB lookup at all.
    const wantsActiveProbing = requestsActiveProbing(selectedScanners);
    const needsOwnershipCheck = wantsActiveProbing || portScan;

    // These five gates do not depend on each other, so they run as ONE wave
    // instead of five sequential round trips (a blocking DNS resolution plus
    // up to four DB queries) in front of every scan. They are still EVALUATED
    // in the original priority order below, so a request failing more than
    // one of them gets exactly the error it got before. The trade-off: a
    // request that fails an early gate now also pays for the later lookups it
    // used to skip, which is a fixed cost paid once against a saving paid on
    // every successful scan.
    const [
      safetyCheck,
      accessCheck,
      ownsUrl,
      requestedIsPublic,
      teamAssignment,
      targetLimit,
    ] = await Promise.all([
      // SSRF protection - validate target is not internal/private. Every
      // advertised scheme, not only http(s): the protocol scanners open a
      // socket to the host for ssh:// and the rest (owner decision D8), and
      // the guard refused all of them, so the feature was documented but
      // unreachable.
      validateScanTarget(normalizedUrl, { schemes: SUPPORTED_PROTOCOLS }),
      // Access rules (blacklist/whitelist)
      checkAccessRules(normalizedUrl),
      needsOwnershipCheck
        ? isUrlOwnedByUser(normalizedUrl, authedUserId)
        : Promise.resolve(true),
      // Public unless the request explicitly says otherwise, or (when it
      // says nothing) the account's own "scans are private by default"
      // setting says otherwise. A request from the browser extension never
      // says, and it auto-scans pages the user only visited, so it is
      // private unless it asks for isPublic: true. See lib/scanner/
      // scan-jobs.ts's finalizeScanSuccess, which skips upsertHostReputation
      // for a scan whose is_public ends up false here.
      resolveScanIsPublic(
        authedUserId,
        typeof isPublic === "boolean" ? isPublic : undefined,
        {
          privateUnlessAsked: isBrowserExtensionRequest(
            request.headers,
            isApiKeyAuth,
          ),
        },
      ),
      // Team assignment. Omitted means a personal scan, which is what every
      // scan was before this: no creation path wrote the column, so GET
      // /api/v3/teams/member-scans could only ever return an empty list
      // however many teams the account belonged to. Only a request that names
      // teams the caller can manage shares the scan with them. `teamIds`
      // shares with several at once; `teamId` is the original single-team
      // form and still works.
      resolveNewScanTeamIds(authedUserId, body),
      // Volume aimed at the TARGET, shared across every account rather than
      // scoped to this caller (see lib/rate-limiting/target-limits.ts). It
      // counts here, inside the same wave as the other gates, so a request
      // that is refused further down still contributes: over-counting a
      // protection limiter fails safe, under-counting it does not.
      checkTargetScanLimit(normalizedUrl, authedUserId),
    ]);

    if (!safetyCheck.safe) {
      return NextResponse.json(
        { error: safetyCheck.reason || "URL blocked for security reasons" },
        { status: 400 },
      );
    }

    if (!accessCheck.allowed) {
      return NextResponse.json(await accessRefusalBody(accessCheck), {
        status: 403,
      });
    }

    // Asked at most once per request: the active-probes gate and the
    // per-target exemption below want the same answer.
    let targetProof: Promise<TargetProofResult> | undefined;
    const proveTarget = () =>
      (targetProof ??= proveUrlTarget(normalizedUrl, authedUserId));

    if (!targetLimit.allowed) {
      // The owner of the server is exempt: this limit exists to stop
      // VulnRadar being pointed at a THIRD party in volume. Owning the zone is
      // not enough, since a zone owner can point a name at anyone's server, so
      // the exemption takes the same server proof active probes do. Paid for
      // only on this rejection path, so an ordinary scan never adds a query.
      if (!(await proveTarget()).ok) {
        return NextResponse.json(
          {
            error: targetScanLimitMessage(targetLimit.rootDomain),
            statusCode: "TARGET_RATE_LIMIT",
          },
          {
            status: 429,
            headers: {
              "Retry-After": String(targetLimit.retryAfterSeconds),
            },
          },
        );
      }
    }

    if (needsOwnershipCheck && !ownsUrl) {
      return NextResponse.json(
        {
          error: wantsActiveProbing
            ? "Active probing requires a verified domain. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface) before requesting active-probes."
            : "Port scanning requires a verified domain. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface) before requesting a port scan.",
          statusCode: "DOMAIN_NOT_VERIFIED",
        },
        { status: 403 },
      );
    }

    // Owning the zone is not owning the server a name in it points at, and
    // the probes are aimed at that server. They run only against the address
    // that served the proof (lib/domains/target-proof.ts).
    const activeProbeProof = wantsActiveProbing ? await proveTarget() : null;
    if (activeProbeProof && !activeProbeProof.ok) {
      return NextResponse.json(
        { error: activeProbeProof.reason, statusCode: activeProbeProof.code },
        { status: 403 },
      );
    }

    if (!teamAssignment.ok) {
      return NextResponse.json(
        { error: teamAssignment.error },
        { status: 400 },
      );
    }

    const protocolType = getProtocolType(normalizedUrl);
    const isRawIpTarget = isRawIpv4(url) || isRawIpv4(normalizedUrl);

    // Progress denominator, computed from exactly what will run — never
    // estimated. Raw IP targets skip the sync engine entirely (HTTP-context
    // checks don't apply), matching executeScan's own gating below.
    const plannedSync = isRawIpTarget
      ? []
      : getPlannedSyncCategories(selectedScanners as Category[] | null);
    const plannedAsync = getPlannedAsyncBranches(
      normalizedUrl,
      selectedScanners,
    );
    const categoriesTotal = plannedSync.length + plannedAsync.length;

    // Create the scan_history row immediately so there is something to
    // poll. This now happens BEFORE any scanning: without a row, there is
    // nowhere to report progress or a result, so a failure here is fatal
    // to the request (unlike before, when the row was best-effort because
    // the client already had the full result in hand either way).
    let scanHistoryId: number;
    let scanPublicId: string;
    let reservedScanId: number | null = null;
    // Asserted rather than annotated: it is assigned inside the reservation
    // callback, which control-flow narrowing cannot see, so an annotated
    // `= null` would read as null for good after it.
    let dailyCharge = null as { recorded: boolean; count: number } | null;
    try {
      // Reserve the concurrency slot and insert the row in one locked
      // transaction so parallel requests can't race past the earlier
      // check-then-act concurrency check and overshoot the cap.
      const reservation = await reserveConcurrentScanSlot(
        authedUserId,
        async (client) => {
          const insertResult = await client.query(
            `INSERT INTO scan_history
               (user_id, url, source, notes, status, started_at, categories_total, is_public, team_id, target_type, target_type_source)
             VALUES ($1, $2, $3, $4, 'pending', NOW(), $5, $6, $7, $8, $9)
             RETURNING id`,
            [
              authedUserId,
              normalizedUrl,
              isApiKeyAuth ? "api" : "web",
              DEFAULT_SCAN_NOTE,
              categoriesTotal,
              requestedIsPublic,
              teamAssignment.primaryTeamId,
              chosenTargetType,
              chosenTargetType === null ? null : "user",
            ],
          );
          const insertedId = insertResult.rows[0]?.id;
          if (!insertedId) throw new Error("Insert returned no id");
          // Charged while the slot is held, once the row that consumes it
          // exists, and the answer is obeyed. The gate above only read the
          // counter, so a burst of requests could all pass it; this capped
          // increment is the one place that decides, and it fails closed on a
          // database error. It used to run after the reservation with its
          // result ignored, which let both cases run a scan nobody paid for.
          dailyCharge = await incrementDailyCountCapped(
            authedUserId,
            dailyQuota.limit,
          );
          return insertedId as number;
        },
      );
      if (!reservation.ok) {
        // Same body the removed pre-check returned, so an API client keying
        // on statusCode sees no change now that the reservation is the only
        // concurrency gate.
        return concurrentScanLimitResponse(reservation.check.message);
      }
      scanHistoryId = reservation.scanId;
      scanPublicId = reservation.publicId;
      reservedScanId = reservation.scanId;
      if (!dailyCharge?.recorded) {
        // quota_refused, as bulk records the same refusal: a limit turned
        // the scan away before anything ran. Closed rather than left pending,
        // so it holds no slot and never shows as stuck.
        await finalizeScanFailureQuietly(
          scanHistoryId,
          DAILY_LIMIT_MESSAGE,
          "quota_refused",
        );
        return rateLimitedResponse(
          {
            ...dailyQuota,
            used: dailyCharge?.count ?? dailyQuota.limit,
            remaining: 0,
          },
          DAILY_LIMIT_MESSAGE,
          { code: "DAILY_LIMIT" },
        );
      }
      // The INSERT above carries the primary team; this writes the rest of
      // the set into scan_history_teams and is a no-op below two teams.
      await attachNewScanTeams(scanHistoryId, teamAssignment.teamIds);
    } catch (err) {
      logError("scan", "failed to create the scan_history row", err, {
        userId: authedUserId,
      });
      // A throw after the reservation leaves a 'pending' row that nothing will
      // ever run, and a pending row holds one of the account's concurrent
      // slots until the stale-scan sweep gets to it.
      if (reservedScanId !== null) {
        await finalizeScanFailureQuietly(
          reservedScanId,
          "The scan could not be started.",
          "internal",
        );
      }
      return NextResponse.json(
        { error: "Failed to start the scan. Please try again." },
        { status: 500 },
      );
    }

    // Kick off the real work detached from this request's lifecycle. Safe
    // here specifically because VulnRadar runs as one persistent Node
    // process (not serverless functions): the function keeps running after
    // this handler returns, with no risk of being killed mid-scan the way
    // it would be on a Vercel-style deployment.
    // Detached from the request lifecycle. A throw BEFORE executeScan arms
    // its watchdog (e.g. getSettings failing) would otherwise leave this row
    // stuck 'pending' forever plus an unhandled rejection, so mark it failed
    // if the background job escapes.
    void executeScan({
      scanId: scanHistoryId,
      url,
      normalizedUrl,
      protocolType,
      isRawIpTarget,
      selectedScanners,
      authedUserId,
      categoriesTotal,
      captureScreenshot,
      portScan,
      source: isApiKeyAuth ? "api" : "web",
      ...(chosenTargetType === null ? {} : { targetType: chosenTargetType }),
      ...(activeProbeProof?.ok
        ? { provenTarget: activeProbeProof.target }
        : {}),
    }).catch(async (err) => {
      const message =
        err instanceof Error ? err.message : "Scan failed to start.";
      logError("scan", "scan failed to start", err, {
        scanId: scanHistoryId,
        userId: authedUserId,
        source: isApiKeyAuth ? "api" : "web",
        url: normalizedUrl,
      });
      await finalizeScanFailureQuietly(scanHistoryId, message);
    });

    // The scan is already running, so a failure to read the quota must not
    // turn into an error response for a request that succeeded.
    let quota: Awaited<ReturnType<typeof buildQuotaBlock>> | undefined;
    try {
      quota = await buildQuotaBlock(authedUserId, keyData);
    } catch (err) {
      logError("scan", "could not read the quota for the response", err, {
        userId: authedUserId,
      });
    }
    const created = {
      scanId: scanHistoryId,
      publicId: scanPublicId,
      status: "running",
      quota,
    };

    // Add rate limit headers from the SAME quota row the gate consumed at the
    // top of this request -- the slot was already counted+inserted there, so we
    // must not call checkRateLimit again (that would insert a second usage row
    // and charge the scan twice). apiKeyRateLimit is always set on this path
    // because the gate ran before we got here.
    if (isApiKeyAuth && apiKeyId && apiKeyRateLimit) {
      return NextResponse.json(created, {
        headers: {
          "X-RateLimit-Limit": String(apiKeyRateLimit.limit),
          "X-RateLimit-Remaining": String(apiKeyRateLimit.remaining),
          "X-RateLimit-Reset": apiKeyRateLimit.resetsAt,
        },
      });
    }

    return NextResponse.json(created);
  } catch (error) {
    logError("scan", "scan request failed", error);
    return NextResponse.json(
      { error: "An unexpected error occurred during the scan." },
      { status: 500 },
    );
  }
});

export const POST = versioned("scan.create", createScan);
