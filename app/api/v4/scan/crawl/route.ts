import { NextRequest, NextResponse } from "next/server";
import {
  burstLimitedResponse,
  concurrentScanLimitResponse,
  rateLimitedResponse,
} from "@/lib/api/rate-limit-response";
import { getSession } from "@/lib/auth";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { parseBearer } from "@/lib/api/bearer";
import { checkRateLimit as checkApiKeyRateLimit } from "@/lib/api/api-keys";
import { authenticateApiKey, type ApiKeyAuth } from "@/lib/api/api-key-auth";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { buildQuotaBlock } from "@/lib/api/quota";
import { versioned } from "@/lib/api/v4/wrap";
import { executeCrawlScan } from "@/lib/scanner/execute-crawl-scan";
import { finalizeScanFailureQuietly } from "@/lib/scanner/scan-jobs";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { DAILY_LIMIT_MESSAGE } from "@/lib/scanner/failure-messages";
import { logError } from "@/lib/logging/log";
import { DEFAULT_SCAN_NOTE } from "@/lib/config/constants";
import { getSetting, getSettings } from "@/lib/config/runtime-config";
import { canMakeRequest } from "@/lib/rate-limiting/daily-limits";
import { getUserPlanLimits } from "@/lib/billing/plan-limits";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import { accessRefusalBody } from "@/lib/scanner/access-refusal";
import {
  checkTargetScanLimit,
  targetScanLimitMessage,
} from "@/lib/rate-limiting/target-limits";
import {
  isBrowserExtensionRequest,
  resolveScanIsPublic,
} from "@/lib/scanner/scan-privacy";
import { isUrlOwnedByUser } from "@/lib/domains/scope";
import {
  proveUrlTarget,
  type TargetProofResult,
} from "@/lib/domains/target-proof";
import { requestsActiveProbing } from "@/lib/scanner/active-probe-catalog";
import { parseScannerSelection } from "@/lib/scanner/scanner-selection";
import { parseTargetTypeChoice } from "@/lib/scanner/target-type-choice";
import { apiVersionOf } from "@/lib/api/versions";
import {
  checkConcurrentScanLimit,
  reserveConcurrentScanSlot,
} from "@/lib/rate-limiting/concurrent-scans";
import { logAction } from "@/lib/auth/authorization";
import {
  resolveNewScanTeamIds,
  attachNewScanTeams,
} from "@/lib/teams/scan-teams";
import { normalizeUrl } from "@/lib/scanner/execute-scan";
import {
  canonicalScanUrl,
  hasControlCharacters,
} from "@/lib/scanner/scan-identity";
import { validateScanTarget } from "@/lib/scanner/safe-fetch";
import { establishScanSession } from "@/lib/scanner/auth/login";
import {
  buildAuthRequestSchema,
  toEphemeralAuth,
} from "@/lib/scanner/auth/request-schema";
import type {
  EphemeralAuthInput,
  ScanAuthReport,
  ScanSessionBinding,
} from "@/lib/scanner/auth/types";
import { scanningPausedResponse } from "@/lib/admin/service-state";

// Wrapped so the request id middleware minted enters the Node-side context:
// the detached crawl below inherits it, and every error row the job writes is
// tied to the request that started it. An unexpected throw here also becomes
// a JSON 500 rather than Next's bare one.
const createCrawlScan = withErrorHandling(async (request: NextRequest) => {
  // PAUSE_SCANNING (and MAINTENANCE_MODE, which implies it). A crawl is the
  // most expensive thing this app can be asked to start, so it is the last
  // path that should be left uncovered by the pause.
  const paused = await scanningPausedResponse();
  if (paused) return paused;

  // Auth: check API key first (Bearer token), then fall back to session cookie
  const bearerToken = parseBearer(request.headers.get("authorization"));
  let apiKeyId: number | null = null;
  let isApiKeyAuth = false;
  let authedUserId: number | null = null;
  // The single api_usage slot this crawl consumes (checkApiKeyRateLimit counts
  // AND inserts atomically). Captured from the gate and reused for the success
  // headers -- calling checkApiKeyRateLimit again there would insert a second
  // usage row and charge the crawl twice.
  let apiKeyRateLimit: Awaited<ReturnType<typeof checkApiKeyRateLimit>> | null =
    null;

  let keyData: ApiKeyAuth | null = null;

  // A Bearer header decides the path, and a session cookie never rescues a bad
  // key: the key branch answers for itself or returns.
  if (bearerToken !== null) {
    // Key, Terms acceptance and scan:write, in that order, in one place.
    const keyAuth = await authenticateApiKey(request, {
      scope: API_KEY_SCOPES.SCAN_WRITE,
    });
    if (!keyAuth.ok) return keyAuth.response;
    keyData = keyAuth.auth;

    // Check API key rate limit (the ONE atomic count+insert for this crawl;
    // reused for the success headers below, never re-called).
    const rateLimit = await checkApiKeyRateLimit(
      keyData.keyId,
      keyData.dailyLimit,
    );
    apiKeyRateLimit = rateLimit;

    if (!rateLimit.allowed) {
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

    const rl = await checkRateLimit({
      key: `crawl:${session.userId}`,
      ...RATE_LIMITS.scan,
    });
    if (!rl.allowed) {
      return burstLimitedResponse(
        rl,
        "Crawl rate limit reached. Please wait before scanning again.",
      );
    }
  }

  // Both branches above either return early or assign authedUserId; this
  // guard only exists so TypeScript (and executeCrawlScan's signature)
  // can treat it as a plain number from here on.
  if (!authedUserId) {
    return NextResponse.json(
      { error: "Unauthorized. Please sign in to scan." },
      { status: 401 },
    );
  }

  // Daily scan quota, based on subscription plan (dailyScans). This is a
  // read-only gate: the crawl executor increments the daily counter once per
  // page it actually scans (execute-crawl-scan.ts's incrementDailyCount loop),
  // so it must NOT also record here. An earlier version called
  // checkAndRecordRequest, which burned one extra slot per crawl (charged the
  // first page twice) and capped pages one lower than the plan allowed.
  const dailyQuota = await canMakeRequest(authedUserId);
  if (!dailyQuota.allowed) {
    return rateLimitedResponse(
      { ...dailyQuota, remaining: 0 },
      DAILY_LIMIT_MESSAGE,
      { code: "DAILY_LIMIT" },
    );
  }

  // Capacity, not demand-shaping -- see POST /api/v3/scan's identical
  // check and lib/rate-limiting/concurrent-scans.ts. A crawl's own tracker
  // row counts as one slot, same as a single-URL scan.
  const concurrency = await checkConcurrentScanLimit(authedUserId);
  if (!concurrency.allowed) {
    return concurrentScanLimitResponse(concurrency.message);
  }

  // After the auth and quota gates on purpose: a caller with no valid
  // credentials is told so before anything is said about their body.
  const parsedBody = await readJsonObject(request);
  if (!parsedBody.ok) return parsedBody.response;
  const body = parsedBody.data;
  const url = body.url;
  const selectedUrls = body.urls as string[] | undefined;
  const scannerSelection = parseScannerSelection(body.scanners);
  if (!scannerSelection.ok) {
    return NextResponse.json(
      { error: scannerSelection.error },
      { status: 400 },
    );
  }
  const scanners = scannerSelection.scanners;
  // v4 only: v3 is frozen, so an old client that happens to send the field is
  // never refused for it.
  const targetChoice = parseTargetTypeChoice(
    apiVersionOf(request) === "v4" ? body.targetType : undefined,
  );
  if (!targetChoice.ok) {
    return NextResponse.json({ error: targetChoice.error }, { status: 400 });
  }
  const chosenTargetType = targetChoice.targetType;
  // Opt-in main-URL screenshot (see ExecuteCrawlScanParams.captureScreenshot).
  // Never implied -- a screenshot spins up a real, metered BrowserBase
  // session, so it only runs when explicitly requested.
  const captureScreenshot = body.captureScreenshot === true;
  // Opt-in curated port/service sweep of the crawl's main host (see
  // ExecuteCrawlScanParams.portScan). Off unless explicitly requested and held
  // to the same verified-domain gate active probing uses, enforced below.
  const portScan = body.portScan === true;
  // Optional authenticated crawl. When an `auth` block is present the crawl
  // establishes a session once and threads it through every page fetch, using
  // the same admin toggle, schema, and limits as the single-page
  // authenticated route. When absent, this route behaves exactly as before:
  // no session, no authenticated flag, unchanged privacy.
  const authRequested = body.auth != null && typeof body.auth === "object";

  if (!url || typeof url !== "string") {
    return NextResponse.json({ error: "URL is required" }, { status: 400 });
  }

  // scanner: per-URL length cap shared with scan/route.ts.
  const maxUrlLength = await getSetting("MAX_URL_LENGTH");
  if (url.length > maxUrlLength) {
    return NextResponse.json(
      {
        error: `URL exceeds maximum length of ${maxUrlLength} characters.`,
      },
      { status: 400 },
    );
  }
  if (Array.isArray(selectedUrls)) {
    for (const u of selectedUrls) {
      if (typeof u === "string" && u.length > maxUrlLength) {
        return NextResponse.json(
          {
            error: `URL exceeds maximum length of ${maxUrlLength} characters.`,
          },
          { status: 400 },
        );
      }
    }
  }

  // Per-plan cap on how many pages ONE crawl may cover. Discovery
  // (CRAWL_DISCOVER_MAX_PAGES) can surface far more pages than this so the
  // picker lists options; the cap here is how many the caller may actually
  // queue for scanning. The client picker enforces the same number from the
  // shipped table (lib/billing/crawl-page-limits.ts), so a longer selectedUrls
  // array here is a bypass attempt and is rejected. Also threaded into
  // executeCrawlScan so the engine's own discovery path respects the same cap.
  //
  // Resolved through getUserPlanLimits rather than the synchronous shipped
  // table: these four numbers now have BILLING_*_CRAWL_PAGES registry entries,
  // so an admin retuning them has to actually take effect here. It returns
  // null when billing is off, which is the same "self-hosted is unlimited"
  // answer the separate BILLING_ENABLED read used to produce, so that read is
  // gone rather than duplicated. getUserPlanLimits, not getPlanLimitsForPlan:
  // it checks billing FIRST, so a self-hosted deployment still never pays for
  // the plan lookup at all.
  const crawlPlanLimits = await getUserPlanLimits(authedUserId);
  const crawlPageLimit = crawlPlanLimits?.crawlPages ?? -1;
  if (
    Array.isArray(selectedUrls) &&
    crawlPageLimit !== -1 &&
    selectedUrls.length > crawlPageLimit
  ) {
    return NextResponse.json(
      {
        error: `Your plan lets you scan up to ${crawlPageLimit} pages per crawl. Deselect some pages or upgrade your plan for more.`,
        statusCode: "CRAWL_PAGE_LIMIT",
      },
      { status: 403 },
    );
  }

  // Accept a bare domain (example.com) exactly like POST /api/v3/scan and the
  // authenticated route: prepend https:// via normalizeUrl before parsing, so
  // the crawl entry never 400s on input the single-page scan accepts. Without
  // this a bare "example.com" from the crawl page-picker hit new URL() raw and
  // failed with "Invalid URL", the rejection the picker's "Scan N pages" step
  // was showing.
  if (hasControlCharacters(url.trim())) {
    return NextResponse.json(
      { error: "The URL contains a control character." },
      { status: 400 },
    );
  }
  let mainUrl: URL;
  try {
    // The one identity POST /api/v3/scan stores the same site under
    // (lib/scanner/scan-identity.ts), so a crawl and a single scan of it share
    // a baseline and finding ids.
    mainUrl = new URL(canonicalScanUrl(url) ?? normalizeUrl(url));
  } catch {
    return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
  }

  if (mainUrl.protocol !== "http:" && mainUrl.protocol !== "https:") {
    return NextResponse.json(
      { error: "Only http and https URLs are allowed" },
      { status: 400 },
    );
  }

  const normalizedMainUrl = mainUrl.href;

  // Validate the optional auth block up front: gate on the same admin setting
  // the single-page route uses (identical 403), normalize a bare-domain
  // loginUrl, and parse it against the shared schema/limits. The session
  // itself is established later, only after the safety and ownership checks
  // below pass. Credential material never leaves this handler.
  let ephemeralAuth: EphemeralAuthInput | null = null;
  if (authRequested) {
    const scanAuthEnabled = await getSetting("SCAN_AUTH_ENABLED");
    if (!scanAuthEnabled) {
      return NextResponse.json(
        { error: "Authenticated scanning is disabled on this deployment." },
        { status: 403 },
      );
    }
    // Same gap-fix as the single-page route: normalize a bare-domain loginUrl
    // (prepend https://) before it reaches the schema's z.string().url() check.
    const authBody = body.auth as Record<string, unknown>;
    if (typeof authBody.loginUrl === "string" && authBody.loginUrl !== "") {
      authBody.loginUrl = normalizeUrl(authBody.loginUrl);
    }
    const { SCAN_AUTH_MAX_SECRET_LENGTH, SCAN_AUTH_MAX_COOKIES } =
      await getSettings([
        "SCAN_AUTH_MAX_SECRET_LENGTH",
        "SCAN_AUTH_MAX_COOKIES",
      ] as const);
    const authSchema = buildAuthRequestSchema({
      maxSecretLength: SCAN_AUTH_MAX_SECRET_LENGTH,
      maxCookies: SCAN_AUTH_MAX_COOKIES,
    });
    const parsedAuth = authSchema.safeParse(body.auth);
    if (!parsedAuth.success) {
      return NextResponse.json(
        {
          error: parsedAuth.error.issues[0]?.message || "Invalid auth block.",
        },
        { status: 400 },
      );
    }
    // Credential material lives only in this local for the rest of the
    // request. It is never assigned anywhere that outlives this handler, and
    // never reaches the DB, a log line, or a response.
    ephemeralAuth = toEphemeralAuth(parsedAuth.data);
  }

  // SSRF guard for the start page, with the same 400 POST /api/v3/scan gives.
  // A crawl had none: a name resolving inside the network got as far as a
  // completed crawl, was charged for it and could publish a /host page for an
  // internal name. Ahead of the login below, so a credential is never sent to
  // a host this would refuse.
  const safetyCheck = await validateScanTarget(normalizedMainUrl);
  if (!safetyCheck.safe) {
    return NextResponse.json(
      { error: safetyCheck.reason || "URL blocked for security reasons" },
      { status: 400 },
    );
  }

  // Check access rules (blacklist/whitelist) for the main URL
  const accessCheck = await checkAccessRules(normalizedMainUrl);
  if (!accessCheck.allowed) {
    return NextResponse.json(await accessRefusalBody(accessCheck), {
      status: 403,
    });
  }

  // Per-target volume, shared across every account (see
  // lib/rate-limiting/target-limits.ts). A crawl is the heaviest thing this
  // product points at a third party -- one scan's worth of requests times the
  // page count -- so it counts against the target's bucket like every other
  // scan, and a verified owner of the domain is exempt. Counted as one, not as
  // one per page: the page count is not known until discovery has run, and
  // charging the bucket per page would make a single legitimate 250-page crawl
  // of an unverified domain lock that domain out for the hour.
  // ref: AUDIT-012#abuse-05
  // The exemption takes the server proof, not only the zone: see POST /scan.
  let targetProof: Promise<TargetProofResult> | undefined;
  const proveTarget = () =>
    (targetProof ??= proveUrlTarget(normalizedMainUrl, authedUserId));
  const crawlTargetLimit = await checkTargetScanLimit(
    normalizedMainUrl,
    authedUserId,
  );
  if (!crawlTargetLimit.allowed && !(await proveTarget()).ok) {
    return NextResponse.json(
      {
        error: targetScanLimitMessage(crawlTargetLimit.rootDomain),
        statusCode: "TARGET_RATE_LIMIT",
      },
      {
        status: 429,
        headers: { "Retry-After": String(crawlTargetLimit.retryAfterSeconds) },
      },
    );
  }

  // Domain ownership: same gate as POST /api/v3/scan -- see that route's
  // own comment for why active-probes needs this and the others don't. A
  // curated port sweep (portScan) is held to the same gate: it makes this
  // server a scan source against the target. A form login is too: it POSTs
  // the caller's username and password to the target's own login page and
  // reports back distinguishably whether they were accepted, which is a
  // credential-stuffing proxy with a success oracle unless the caller has
  // proven they control the domain. Header and cookie auth stay ungated --
  // the caller is supplying a session they already hold. One check covers
  // all three; the `||` chain short-circuits so an ordinary crawl never pays
  // for the DB lookup.
  const wantsActiveProbing = requestsActiveProbing(scanners);
  const submitsCredentials = ephemeralAuth?.method === "form";
  if (
    (wantsActiveProbing || portScan || submitsCredentials) &&
    !(await isUrlOwnedByUser(normalizedMainUrl, authedUserId))
  ) {
    return NextResponse.json(
      {
        error: wantsActiveProbing
          ? "Active probing requires a verified domain. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface) before requesting active-probes."
          : portScan
            ? "Port scanning requires a verified domain. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface) before requesting a port scan."
            : "A form login submits the username and password you supply to the target's own login page, so it requires a verified domain. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface), or use header or cookie authentication with a session you already hold.",
        statusCode: "DOMAIN_NOT_VERIFIED",
      },
      { status: 403 },
    );
  }

  // Establish the authenticated session once, after the safety and ownership
  // checks above, and abort before creating any scan row if the login cannot
  // be trusted -- exactly like the single-page authenticated route. On failure
  // nothing is persisted and no credential material is echoed: the 422 body
  // carries only the non-secret authReport (status/method/reason).
  // The probes and a form login are aimed at the server, and owning the zone
  // does not make that server the caller's. Both run against the address that
  // served the proof and nowhere else (lib/domains/target-proof.ts).
  const serverProof =
    wantsActiveProbing || submitsCredentials ? await proveTarget() : null;
  if (serverProof && !serverProof.ok) {
    return NextResponse.json(
      { error: serverProof.reason, statusCode: serverProof.code },
      { status: 403 },
    );
  }
  const provenTarget = serverProof?.ok ? serverProof.target : undefined;

  let session: ScanSessionBinding | null = null;
  if (ephemeralAuth) {
    const loginResult = await establishScanSession(
      ephemeralAuth,
      normalizedMainUrl,
      authedUserId,
      provenTarget,
    );
    if (!loginResult.ok) {
      const authReport: ScanAuthReport = {
        status: "failed",
        method: ephemeralAuth.method,
        reason: loginResult.reason,
      };
      return NextResponse.json(
        {
          error: `Authenticated crawl aborted: ${loginResult.reason}`,
          status: 422,
          statusCode: "AUTH_FAILED",
          authReport,
        },
        { status: 422 },
      );
    }
    session = loginResult.session;
  }

  // Public by default (matches scan_history.is_public's DB default), unless
  // the request explicitly says otherwise, or (when it says nothing) the
  // account's own "scans are private by default" setting says otherwise.
  // Resolved this late so a request rejected above never pays for the
  // account-default lookup. See lib/scanner/scan-jobs.ts's
  // finalizeScanSuccess, the shared completion path for this and
  // scan/route.ts.
  //
  // An authenticated crawl is the exception: it sees whatever a logged-in
  // area renders, a strictly more sensitive default than any logged-out crawl,
  // so it is private unless THIS request explicitly sets isPublic:true --
  // never the is_public default and never the account "private by default"
  // setting, from either direction. Mirrors the single-page route's
  // requestedIsPublic. The extension's "deep" mode lands here, and like its
  // single-page scans it never sends isPublic, so it is private unless asked.
  const requestedIsPublic = ephemeralAuth
    ? body.isPublic === true
    : await resolveScanIsPublic(
        authedUserId,
        typeof body.isPublic === "boolean" ? body.isPublic : undefined,
        {
          privateUnlessAsked: isBrowserExtensionRequest(
            request.headers,
            isApiKeyAuth,
          ),
        },
      );

  // Team assignment for the tracker row. Omitted means a personal crawl;
  // only a request that names teams the caller can manage shares it.
  // `teamIds` shares with several at once, `teamId` is the original
  // single-team form. The per-page rows executeCrawlScan inserts are not
  // covered here: it copies the tracker's scan_history.team_id onto each
  // page, so a multi-team crawl currently shares its discovered pages with
  // the PRIMARY team only -- see lib/scanner/execute-crawl-scan.ts.
  const teamAssignment = await resolveNewScanTeamIds(authedUserId, body);
  if (!teamAssignment.ok) {
    return NextResponse.json({ error: teamAssignment.error }, { status: 400 });
  }

  // Create the tracker row immediately so there is something to poll. Page
  // discovery and the daily-quota check both depend on work that happens
  // in the background (discovery is itself a multi-fetch crawl), so unlike
  // scan/route.ts, the "categories total" for this row starts at 0 and is
  // filled in once the page count is known — see executeCrawlScan.
  let scanHistoryId: number;
  let scanPublicId: string;
  let reservedScanId: number | null = null;
  try {
    // Reserve the concurrency slot and insert the tracker row in one locked
    // transaction so parallel crawls can't race past the earlier
    // check-then-act concurrency check and overshoot the cap.
    const reservation = await reserveConcurrentScanSlot(
      authedUserId,
      async (client) => {
        const insertResult = await client.query(
          `INSERT INTO scan_history
             (user_id, url, source, notes, status, started_at, categories_total, is_public, team_id, target_type, target_type_source)
           VALUES ($1, $2, $3, $4, 'pending', NOW(), 0, $5, $6, $7, $8)
           RETURNING id`,
          [
            authedUserId,
            normalizedMainUrl,
            isApiKeyAuth ? "api" : "web",
            DEFAULT_SCAN_NOTE,
            requestedIsPublic,
            teamAssignment.primaryTeamId,
            chosenTargetType,
            chosenTargetType === null ? null : "user",
          ],
        );
        const insertedId = insertResult.rows[0]?.id;
        if (!insertedId) throw new Error("Insert returned no id");
        return insertedId as number;
      },
    );
    if (!reservation.ok) {
      return concurrentScanLimitResponse(reservation.check.message);
    }
    scanHistoryId = reservation.scanId;
    scanPublicId = reservation.publicId;
    reservedScanId = reservation.scanId;
    // The INSERT above carries the primary team; this writes the rest of the
    // set into scan_history_teams and is a no-op below two teams.
    await attachNewScanTeams(scanHistoryId, teamAssignment.teamIds);
  } catch (err) {
    logError("scan", "could not create the crawl's tracker row", err, {
      userId: authedUserId,
      source: isApiKeyAuth ? "api" : "web",
      url: normalizedMainUrl,
    });
    // A throw after the reservation leaves a 'pending' tracker row that
    // nothing will ever run, holding one of the account's concurrent slots
    // until the stale-scan sweep gets to it.
    if (reservedScanId !== null) {
      await finalizeScanFailureQuietly(
        reservedScanId,
        "The crawl could not be started.",
        "internal",
      );
    }
    return NextResponse.json(
      { error: "Failed to start the crawl scan. Please try again." },
      { status: 500 },
    );
  }

  // Kick off discovery + scanning detached from this request's lifecycle.
  // Safe here specifically because VulnRadar runs as one persistent Node
  // process, not serverless functions.
  void executeCrawlScan({
    scanId: scanHistoryId,
    publicId: scanPublicId,
    normalizedMainUrl,
    mainOrigin: mainUrl.origin,
    selectedUrls,
    scanners,
    authedUserId,
    isApiKeyAuth,
    captureScreenshot,
    portScan,
    crawlPageLimit,
    // Each discovered page's row inherits the crawl's privacy. Without this,
    // scan_history.is_public defaults to true and a private/authenticated
    // crawl would publish every page it touched.
    isPublic: requestedIsPublic,
    ...(chosenTargetType === null ? {} : { targetType: chosenTargetType }),
    // In-memory session only when the crawl authenticated -- never persisted.
    ...(session ? { session, authenticated: true } : {}),
    ...(wantsActiveProbing && provenTarget ? { provenTarget } : {}),
  }).catch(async (err) => {
    // A throw BEFORE executeCrawlScan arms its watchdog (e.g. getSettings
    // failing) would otherwise leave this row stuck 'pending' forever plus an
    // unhandled rejection; mark it failed if the background job escapes.
    logError("scan", "crawl dispatch failed", err, {
      scanId: scanHistoryId,
      userId: authedUserId,
      source: isApiKeyAuth ? "api" : "web",
      url: normalizedMainUrl,
    });
    const message =
      err instanceof Error ? err.message : "Crawl scan failed to start.";
    await finalizeScanFailureQuietly(scanHistoryId, message, "internal");
  });

  // Audit the non-secret fact that an authenticated crawl ran: origin, method,
  // and the login outcome only -- never a username, password, header value, or
  // cookie value reaches this string.
  if (ephemeralAuth && session) {
    await logAction(
      authedUserId,
      authedUserId,
      "scan.authenticated",
      `Ran an authenticated crawl of ${mainUrl.origin} (${ephemeralAuth.method} auth, result: ${
        session.lost ? "lost" : "authenticated"
      }).`,
    );
  }

  // The crawl is already running, so a failure to read the quota must not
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

  // Add rate limit headers from the SAME api_usage slot the gate consumed at
  // the top of this request. The slot was already counted+inserted there, so we
  // must not call checkApiKeyRateLimit again (that would insert a second usage
  // row and charge the crawl twice). apiKeyRateLimit is always set on this path.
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
});

export const POST = versioned("scan.createCrawl", createCrawlScan);
