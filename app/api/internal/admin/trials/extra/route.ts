import { NextResponse } from "next/server";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { getClientIp } from "@/lib/api/request-utils";
import { grantExtraTrial } from "@/lib/admin/trial-extra";
import { EXTRA_TRIAL_REASON_MAX } from "@/lib/admin/trial-extra-shared";
import { logError } from "@/lib/logging/log";
import { noticeAccountChange } from "@/lib/admin/account-change-notice";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/internal/admin/trials/extra  { userId, reason }
 *
 * Allows one more free trial to a person who already had theirs. Under
 * GRANT_PREMIUM, the gift permission, because both hand out a plan the person
 * did not pay for. Refused from an impersonation session; the origin check
 * middleware.ts gives every state-changing API request covers CSRF.
 */
export const POST = withErrorHandling(async (request: Request) => {
  const admin = await requirePermission(STAFF_PERMISSIONS.GRANT_PREMIUM);
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const refused = refuseWhileImpersonating(admin, "Allowing another trial");
  if (refused) return refused;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { userId } = parsed.data;
  const reason =
    typeof parsed.data.reason === "string" ? parsed.data.reason.trim() : "";
  if (
    typeof userId !== "number" ||
    !Number.isSafeInteger(userId) ||
    userId < 1
  ) {
    return NextResponse.json(
      { error: "userId must be a positive whole number." },
      { status: 400 },
    );
  }
  if (!reason || reason.length > EXTRA_TRIAL_REASON_MAX) {
    return NextResponse.json(
      {
        error: `Give a reason of up to ${EXTRA_TRIAL_REASON_MAX} characters.`,
      },
      { status: 400 },
    );
  }

  try {
    const outcome = await grantExtraTrial({
      userId,
      staffId: admin.id,
      reason,
    });
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status },
      );
    }
    await logAction(
      admin.id,
      userId,
      "trial.extra_granted",
      `Allowed one more free trial. Reason: ${reason}`,
      await getClientIp(),
    );
    // The reason is staff's own note and stays in the audit row.
    await noticeAccountChange(userId, "trialAllowed");
    return NextResponse.json({ success: true });
  } catch (error) {
    logError("admin-trials", "Allowing an extra trial failed", error, {
      adminId: admin.id,
      userId,
    });
    return NextResponse.json(
      { error: "The extra trial could not be allowed." },
      { status: 500 },
    );
  }
});
