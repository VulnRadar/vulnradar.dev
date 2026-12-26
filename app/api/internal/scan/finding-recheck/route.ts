import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { burstLimitedResponse } from "@/lib/api/rate-limit-response";
import { scanningPausedResponse } from "@/lib/admin/service-state";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import {
  checkTargetScanLimit,
  targetScanLimitMessage,
} from "@/lib/rate-limiting/target-limits";
import { validateScanTarget } from "@/lib/scanner/safe-fetch";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import { accessRefusalBody } from "@/lib/scanner/access-refusal";
import { isUrlOwnedByUser } from "@/lib/domains/scope";
import {
  proveUrlTarget,
  type TargetProofResult,
} from "@/lib/domains/target-proof";
import { requestsActiveProbing } from "@/lib/scanner/active-probe-catalog";
import { canonicalScanUrl } from "@/lib/scanner/scan-identity";
import {
  getProtocolType,
  isRawIpv4,
  normalizeUrl,
} from "@/lib/scanner/execute-scan";
import {
  FINDING_RECHECKS_PER_DAY,
  markFindingFixedByRecheck,
  recheckCategoryOf,
  recordRecheckFactor,
  rerunFindingCheck,
} from "@/lib/scanner/finding-recheck";
import { currentFindingId } from "@/lib/scanner/previous-scan";
import type { Vulnerability } from "@/lib/scanner/types";
import { logError } from "@/lib/logging/log";

export const runtime = "nodejs";

const RecheckSchema = z.object({
  scanId: z.union([z.string().min(1).max(64), z.number().int().positive()]),
  findingId: z.string().min(1).max(200),
});

const DAY_SECONDS = 24 * 60 * 60;

/**
 * POST /api/internal/scan/finding-recheck { scanId, findingId }: re-run the
 * one category the finding's check belongs to and answer whether the finding
 * is still there, marking it fixed when it is gone. Writes no scan_history
 * row (lib/scanner/finding-recheck.ts says why) and spends no daily scan
 * allowance; it has its own daily cap and shares the per-target limiter.
 */
export const POST = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) return ApiResponse.unauthorized();
  const refused = refuseWhileImpersonating(session, "Re-checking a finding");
  if (refused) return refused;

  const paused = await scanningPausedResponse();
  if (paused) return paused;

  const parsedBody = await readJsonObject(req);
  if (!parsedBody.ok) return parsedBody.response;
  const parsed = RecheckSchema.safeParse(parsedBody.data);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid request", details: parsed.error.flatten() },
      { status: 400 },
    );
  }
  const { findingId } = parsed.data;

  const scan = await resolveScanRow(String(parsed.data.scanId));
  // The remediation rule: the owner, or a teammate who can manage the scan.
  // Anyone else gets the same 404 as a scan that does not exist.
  if (
    !scan ||
    (scan.user_id !== session.userId &&
      !(await getScanResourceAccess(session.userId, scan)).canWrite)
  ) {
    return ApiResponse.notFound("Scan not found");
  }
  if (scan.status !== "completed") {
    return ApiResponse.conflict("Only a finished scan can be re-checked.");
  }

  const findings =
    typeof scan.findings === "string"
      ? (JSON.parse(scan.findings) as unknown)
      : scan.findings;
  const stored = Array.isArray(findings)
    ? (findings as unknown[]).find(
        (f): f is Vulnerability =>
          !!f &&
          typeof f === "object" &&
          (f as { id?: unknown }).id === findingId,
      )
    : undefined;
  if (!stored) return ApiResponse.notFound("That finding is not on this scan.");

  // A crawl's findings are merged across its pages and an authenticated
  // scan's came from behind a sign-in; a re-check of the start URL without
  // either would call them gone.
  if (scan.result_meta?.crawl || scan.authenticated) {
    return ApiResponse.error(
      "A finding from a crawl or a signed-in scan can only be confirmed by running that scan again.",
      422,
    );
  }
  const url = canonicalScanUrl(scan.url) ?? normalizeUrl(scan.url);
  const category = recheckCategoryOf(findingId);
  if (!category || getProtocolType(url) !== "http") {
    return ApiResponse.error(
      "This finding cannot be re-checked on its own. Run a full scan to confirm it.",
      422,
    );
  }

  const rl = await checkRateLimit({
    key: `finding-recheck:${session.userId}`,
    maxAttempts: FINDING_RECHECKS_PER_DAY,
    windowSeconds: DAY_SECONDS,
  });
  if (!rl.allowed) {
    return burstLimitedResponse(
      rl,
      `You have used today's ${FINDING_RECHECKS_PER_DAY} re-checks. Run a full scan, or re-check again tomorrow.`,
    );
  }

  // The same target gates a new scan passes (app/api/v4/scan/route.ts): the
  // address may have moved somewhere private or onto the blocklist since.
  const wantsActiveProbing = requestsActiveProbing([category]);
  const [safetyCheck, accessCheck, targetLimit, ownsUrl] = await Promise.all([
    validateScanTarget(url),
    checkAccessRules(url),
    checkTargetScanLimit(url, session.userId),
    wantsActiveProbing
      ? isUrlOwnedByUser(url, session.userId)
      : Promise.resolve(true),
  ]);
  if (!safetyCheck.safe) {
    return ApiResponse.error(
      safetyCheck.reason || "URL blocked for security reasons",
    );
  }
  if (!accessCheck.allowed) {
    const { error, ...refusal } = await accessRefusalBody(accessCheck);
    return ApiResponse.forbidden(error, refusal);
  }
  if (!ownsUrl) {
    return ApiResponse.forbidden(
      "Active probing requires a verified domain. Verify ownership of this domain (or its parent) on the Attack surface page (/attack-surface) first.",
    );
  }
  // Owning the zone is not owning the server a name in it points at, so a
  // probe re-check, and the per-target exemption, take the server proof too,
  // and the probes then connect to the address that served it.
  let targetProof: Promise<TargetProofResult> | undefined;
  const proveTarget = () =>
    (targetProof ??= proveUrlTarget(url, session.userId));
  const probeProof = wantsActiveProbing ? await proveTarget() : null;
  if (probeProof && !probeProof.ok) {
    return NextResponse.json(
      { error: probeProof.reason, statusCode: probeProof.code },
      { status: 403 },
    );
  }
  if (!targetLimit.allowed && !(await proveTarget()).ok) {
    return NextResponse.json(
      {
        error: targetScanLimitMessage(targetLimit.rootDomain),
        statusCode: "TARGET_RATE_LIMIT",
      },
      {
        status: 429,
        headers: { "Retry-After": String(targetLimit.retryAfterSeconds) },
      },
    );
  }

  try {
    // A scan stored before canonical URLs hashed its ids from the old
    // spelling; the re-run produces today's id for the same finding.
    const currentId = currentFindingId(stored, scan.url);
    const outcome = await rerunFindingCheck(url, currentId, category, {
      skipPage: isRawIpv4(scan.url) || isRawIpv4(url),
      ...(probeProof?.ok ? { provenTarget: probeProof.target } : {}),
    });
    if (outcome.kind === "inconclusive") {
      return ApiResponse.error(
        `${outcome.reason} Nothing was changed; try again or run a full scan.`,
        502,
      );
    }
    const checkedAt = new Date();
    if (!outcome.stillPresent) {
      await markFindingFixedByRecheck(
        session.userId,
        findingId,
        scan.url,
        checkedAt,
      );
    } else {
      await recordRecheckFactor(scan.id, stored, checkedAt);
    }
    return NextResponse.json({
      stillPresent: outcome.stillPresent,
      checkedAt: checkedAt.toISOString(),
    });
  } catch (err) {
    logError("scan", "finding re-check failed", err, {
      userId: session.userId,
      scanId: scan.id,
    });
    return NextResponse.json(
      { error: "The re-check could not be completed." },
      { status: 500 },
    );
  }
});
