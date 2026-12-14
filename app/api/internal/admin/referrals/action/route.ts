import { NextResponse } from "next/server";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { getClientIp } from "@/lib/api/request-utils";
import { getStripe } from "@/lib/billing/stripe";
import { applyReferralAction } from "@/lib/admin/referrals";
import {
  REFERRAL_STAFF_ACTIONS,
  type ReferralStaffAction,
} from "@/lib/admin/referrals-shared";
import { logError } from "@/lib/logging/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function isAction(value: unknown): value is ReferralStaffAction {
  return (
    typeof value === "string" &&
    (REFERRAL_STAFF_ACTIONS as readonly string[]).includes(value)
  );
}

/** Each action's audit row, written with its name as a literal so the audit
 *  registry test can read every name this route logs. */
async function audit(
  action: ReferralStaffAction,
  adminId: number,
  targetUserId: number | null,
  details: string,
  ip: string,
): Promise<void> {
  switch (action) {
    case "hold":
      return logAction(adminId, targetUserId, "referral.hold", details, ip);
    case "release":
      return logAction(adminId, targetUserId, "referral.release", details, ip);
    case "reject":
      return logAction(adminId, targetUserId, "referral.reject", details, ip);
    case "reverse":
      return logAction(adminId, targetUserId, "referral.reverse", details, ip);
    case "disable_code":
      return logAction(
        adminId,
        targetUserId,
        "referral.disable_code",
        details,
        ip,
      );
  }
}

/**
 * POST /api/internal/admin/referrals/action  { action, referralId }
 *
 * hold, release, reject, reverse, or disable_code (the code the referral was
 * made with). GRANT_CREDITS, the billing role's grant for spendable balance,
 * because these decide whether somebody's credit is paid or taken back.
 * Refused from an impersonation session, like every other route that moves a
 * customer's money. The origin check every state-changing API request gets
 * from middleware.ts covers CSRF, as it does for the other admin actions.
 */
export const POST = withErrorHandling(async (request: Request) => {
  const admin = await requirePermission(STAFF_PERMISSIONS.GRANT_CREDITS);
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const refused = refuseWhileImpersonating(admin, "Changing a referral");
  if (refused) return refused;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { action, referralId } = parsed.data;
  if (!isAction(action)) {
    return NextResponse.json(
      { error: `action must be one of ${REFERRAL_STAFF_ACTIONS.join(", ")}.` },
      { status: 400 },
    );
  }
  if (
    typeof referralId !== "number" ||
    !Number.isSafeInteger(referralId) ||
    referralId < 1
  ) {
    return NextResponse.json(
      { error: "referralId must be a positive whole number." },
      { status: 400 },
    );
  }

  try {
    const outcome = await applyReferralAction({
      action,
      referralId,
      staffId: admin.id,
      getStripe,
    });
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status },
      );
    }
    await audit(
      action,
      admin.id,
      outcome.targetUserId,
      outcome.message,
      await getClientIp(),
    );
    return NextResponse.json({ success: true, message: outcome.message });
  } catch (error) {
    logError("admin-referrals", "A referral action failed", error, {
      adminId: admin.id,
      referralId,
      action,
    });
    return NextResponse.json(
      { error: "The referral could not be changed." },
      { status: 500 },
    );
  }
});
