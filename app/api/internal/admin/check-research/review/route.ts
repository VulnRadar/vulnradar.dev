import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { getClientIp } from "@/lib/api/request-utils";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import {
  NOTHING_TO_REVIEW,
  startDraftReview,
} from "@/lib/check-research/ai-review";
import { NO_PROVIDER_NOTE } from "@/lib/check-research/draft";
import { ALREADY_RUNNING, tokensUsedLast24h } from "@/lib/check-research/run";
import { researchCaps } from "@/lib/check-research/worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const REFUSED: Record<string, string> = {
  [NO_PROVIDER_NOTE]: "This server has no AI provider configured.",
  [ALREADY_RUNNING]: "A check research run is going. Try again when it ends.",
  [NOTHING_TO_REVIEW]:
    "No draft is ready for a review: each one needs a passed gate first.",
};

/**
 * POST /api/internal/admin/check-research/review
 *
 * The server's AI reviews the waiting drafts: the ones it is sure of are
 * approved and enabled in this admin's name, the rest keep its reason. Goes
 * on after the answer (202). 409 without a provider, with nothing to review or
 * while another run holds the lock; 429 once the daily token cap is spent.
 */
export const POST = withErrorHandling(async () => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const blocked = refuseWhileImpersonating(admin, "Reviewing check drafts");
  if (blocked) return blocked;

  const [caps, tokens, ip] = await Promise.all([
    researchCaps(),
    tokensUsedLast24h(),
    getClientIp(),
  ]);
  if (tokens >= caps.dailyTokenCap) {
    return NextResponse.json(
      {
        error: `Check research has spent ${tokens} of its ${caps.dailyTokenCap} tokens in the last 24 hours. Raise the daily cap or wait.`,
      },
      // shortcut: the cap is a rolling 24 hours, so an hour is a hint, not when room frees; compute it from the oldest run if a client ever retries on it.
      { status: 429, headers: { "Retry-After": "3600" } },
    );
  }

  const started = await startDraftReview({
    actor: { id: admin.id, ip },
    dailyTokenCap: caps.dailyTokenCap,
  });
  if (!started.ok) {
    return NextResponse.json(
      { error: REFUSED[started.reason] ?? "The review did not start." },
      { status: 409 },
    );
  }
  await logAction(
    admin.id,
    null,
    "check_research.review_started",
    `Asked AI to review ${started.drafts} check draft${started.drafts === 1 ? "" : "s"}`,
    ip,
  );
  return NextResponse.json(
    { started: true, drafts: started.drafts },
    { status: 202 },
  );
});
