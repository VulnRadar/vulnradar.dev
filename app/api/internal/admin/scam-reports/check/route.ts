import { NextRequest, NextResponse } from "next/server";
import { scanningPausedResponse } from "@/lib/admin/service-state";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import { checkLink } from "@/lib/scanner/scam/check";
import { reportedLink } from "@/lib/scanner/scam/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * POST /api/internal/admin/scam-reports/check { id }
 *
 * What the link check says today about a reported link, for staff who are
 * about to decide. Our server opens the link, the staff member's browser never
 * does. It takes a report id and not a link, so it cannot be pointed anywhere
 * else.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const staff = await requirePermission(STAFF_PERMISSIONS.MODERATE_CONTENT);
  if (!staff) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const paused = await scanningPausedResponse();
  if (paused) return paused;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { id } = parsed.data;
  const link =
    typeof id === "number" && Number.isSafeInteger(id) && id > 0
      ? await reportedLink(id)
      : null;
  if (!link) {
    return NextResponse.json(
      { error: "This report no longer exists." },
      { status: 404 },
    );
  }
  const result = await checkLink(
    new URL(link),
    async (hop) => (await checkAccessRules(hop.href)).allowed,
  );
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
});
