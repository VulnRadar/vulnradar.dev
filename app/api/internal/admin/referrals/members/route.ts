import { NextResponse, type NextRequest } from "next/server";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import {
  hasStaffPermission,
  STAFF_PERMISSIONS,
} from "@/lib/auth/permissions-client";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parsePagination } from "@/lib/api/pagination";
import { getClientIp } from "@/lib/api/request-utils";
import { listReferralMembers, setReferralCode } from "@/lib/admin/referrals";
import type { ReferralMembersResponse } from "@/lib/admin/referrals-shared";
import { normaliseReferralCode } from "@/lib/referrals/code";
import { logError } from "@/lib/logging/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/internal/admin/referrals/members?q=&page=&limit=
 *
 * Everyone who joined the referral program, whether or not anybody signed up
 * with their code yet. `q` is part of an email or name, or a whole code.
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const params = request.nextUrl.searchParams;
  const { page, limit, offset } = parsePagination(params, {
    defaultLimit: 10,
    maxLimit: 100,
  });
  try {
    const list = await listReferralMembers(
      params.get("q")?.trim().slice(0, 255) || null,
      limit,
      offset,
    );
    const body: ReferralMembersResponse = {
      ...list,
      page,
      limit,
      canAct: hasStaffPermission(admin.role, STAFF_PERMISSIONS.GRANT_CREDITS),
    };
    return NextResponse.json(body);
  } catch (error) {
    logError("admin-referrals", "Could not read the members", error, {
      adminId: admin.id,
    });
    return NextResponse.json(
      { error: "Failed to load the members." },
      { status: 500 },
    );
  }
});

/**
 * POST /api/internal/admin/referrals/members  { userId, code }
 *
 * Give a member a code of your choice. Same grant and impersonation rule as
 * the other referral actions.
 */
export const POST = withErrorHandling(async (request: Request) => {
  const admin = await requirePermission(STAFF_PERMISSIONS.GRANT_CREDITS);
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const refused = refuseWhileImpersonating(admin, "Changing a referral code");
  if (refused) return refused;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { userId } = parsed.data;
  const code = normaliseReferralCode(parsed.data.code);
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
  if (!code) {
    return NextResponse.json(
      { error: "A code is 4 to 16 letters and digits." },
      { status: 400 },
    );
  }

  try {
    const outcome = await setReferralCode(userId, code);
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.error },
        { status: outcome.status },
      );
    }
    await logAction(
      admin.id,
      outcome.targetUserId,
      "referral.set_code",
      outcome.message,
      await getClientIp(),
    );
    return NextResponse.json({ success: true, message: outcome.message });
  } catch (error) {
    logError("admin-referrals", "Changing a referral code failed", error, {
      adminId: admin.id,
      userId,
    });
    return NextResponse.json(
      { error: "The code could not be changed." },
      { status: 500 },
    );
  }
});
