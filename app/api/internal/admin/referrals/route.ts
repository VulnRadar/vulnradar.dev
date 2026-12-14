import { NextResponse, type NextRequest } from "next/server";
import { requirePermission } from "@/lib/auth/authorization";
import {
  hasStaffPermission,
  STAFF_PERMISSIONS,
} from "@/lib/auth/permissions-client";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parsePagination } from "@/lib/api/pagination";
import { listReferrals, readReferralTotals } from "@/lib/admin/referrals";
import {
  parseReferralFilters,
  type ReferralsResponse,
} from "@/lib/admin/referrals-shared";
import { isReferralProgramOn } from "@/lib/referrals/program";
import { logError } from "@/lib/logging/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/internal/admin/referrals?state=&hold=1&code=&page=&limit=
 *
 * Admin > Referrals: the program totals and one page of referrals with their
 * events. Read with VIEW_BILLING_OVERVIEW, the Revenue grant; `canAct` says
 * whether the caller also holds GRANT_CREDITS, which the action route
 * requires. Answers while the program is switched off, because rows already
 * recorded keep converting, paying out and reversing.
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
  const parsed = parseReferralFilters(params);
  if (!parsed.ok) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const { page, limit, offset } = parsePagination(params, {
    defaultLimit: 25,
    maxLimit: 100,
  });

  try {
    const [totals, list, programOn] = await Promise.all([
      readReferralTotals(),
      listReferrals(parsed.filters, limit, offset),
      isReferralProgramOn(),
    ]);
    const body: ReferralsResponse = {
      totals,
      rows: list.rows,
      total: list.total,
      page,
      limit,
      canAct: hasStaffPermission(admin.role, STAFF_PERMISSIONS.GRANT_CREDITS),
      programOn,
    };
    return NextResponse.json(body);
  } catch (error) {
    logError("admin-referrals", "Could not read the referrals", error, {
      adminId: admin.id,
    });
    return NextResponse.json(
      { error: "Failed to load referrals." },
      { status: 500 },
    );
  }
});
