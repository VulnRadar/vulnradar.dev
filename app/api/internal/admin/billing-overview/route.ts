import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { ApiResponse, parseBody, withErrorHandling } from "@/lib/api/api-utils";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { getStripe } from "@/lib/billing/stripe";
import { stripeKeyMode } from "@/lib/billing/stripe-mode";
import { getAiUsageReport } from "@/lib/admin/ai-usage-report";
import { getRevenueReadModel } from "@/lib/admin/revenue/read-model";
import { reconcileWithStripe } from "@/lib/admin/revenue/reconcile";
import type { RevenueOverview } from "@/lib/admin/revenue/types";
import { logError } from "@/lib/logging/log";
import { pluralize } from "@/lib/ui/plural";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function forbidden() {
  return NextResponse.json(
    { error: "Admin access required." },
    { status: 403 },
  );
}

/**
 * GET /api/internal/admin/billing-overview
 *
 * The Revenue page: lib/admin/revenue/read-model.ts, from the local database
 * only (users, the billing_events ledger and mrr_snapshots), never a Stripe
 * call. The shape is RevenueOverview in lib/admin/revenue/types.ts.
 *
 * `aiUsage` is the site-wide AI token spend (lib/admin/ai-usage-report.ts),
 * a failure domain of its own: null when it could not be read, which leaves
 * the revenue figures intact.
 */
export const GET = withErrorHandling(async () => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW,
  );
  if (!admin) return forbidden();

  try {
    const readModel = await getRevenueReadModel();
    const aiUsage = await getAiUsageReport().catch((err) => {
      logError(
        "admin-billing-overview",
        "Could not build the AI usage report",
        err,
      );
      return null;
    });
    const body: RevenueOverview = { ...readModel, aiUsage };
    return NextResponse.json(body);
  } catch (error) {
    logError(
      "admin-billing-overview",
      "Could not build the revenue overview",
      error,
    );
    return NextResponse.json(
      { error: "Failed to build billing overview." },
      { status: 500 },
    );
  }
});

/** Each run lists every subscription in Stripe, up to five API calls. */
const RECONCILE_PER_HOUR = 6;

/**
 * POST /api/internal/admin/billing-overview  { "action": "reconcile" }
 *
 * "Compare with Stripe": lists the account's subscriptions and reports where
 * the users table disagrees (lib/admin/revenue/reconcile.ts). Read only.
 * Rate limited per admin because every run spends Stripe API calls, and 503
 * when this deployment has no Stripe key.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW,
  );
  if (!admin) return forbidden();

  const parsed = await parseBody<unknown>(request);
  if (!parsed.success) return ApiResponse.badRequest(parsed.error);
  const body = parsed.data;
  if (
    !body ||
    typeof body !== "object" ||
    (body as { action?: unknown }).action !== "reconcile"
  ) {
    return ApiResponse.badRequest(
      'Unknown action. Send {"action":"reconcile"}.',
    );
  }

  const stripe = getStripe();
  if (!stripe) {
    return NextResponse.json(
      { error: "Stripe is not configured on this deployment." },
      { status: 503 },
    );
  }

  const limit = await checkRateLimit({
    key: `admin-billing-reconcile:${admin.id}`,
    maxAttempts: RECONCILE_PER_HOUR,
    windowSeconds: 60 * 60,
  });
  if (!limit.allowed) {
    return ApiResponse.tooManyRequests(
      `Stripe can be compared ${RECONCILE_PER_HOUR} times an hour. Try again in ${pluralize(Math.ceil(limit.retryAfterSeconds / 60), "minute")}.`,
      limit.retryAfterSeconds,
    );
  }

  try {
    return NextResponse.json(
      await reconcileWithStripe(stripe, stripeKeyMode()),
    );
  } catch (error) {
    logError("admin-billing-overview", "Could not compare with Stripe", error);
    return NextResponse.json(
      { error: "Could not read subscriptions from Stripe." },
      { status: 502 },
    );
  }
});
