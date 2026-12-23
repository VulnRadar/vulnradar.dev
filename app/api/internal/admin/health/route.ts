import { NextResponse } from "next/server";
import { requireStaff } from "@/lib/auth/authorization";
import { withErrorHandling } from "@/lib/api/api-utils";
import { readHealth } from "@/lib/admin/health";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v3/admin/health
 *
 * AUDIT-014 qols-02: the admin panel's landing view was ten headcount
 * aggregates, none of which can go red, so nothing in the panel answered
 * "is anything wrong right now". Every signal that CAN go red already
 * existed, one nav click away each, and none was summarised anywhere: the
 * scanner backlog only while the Scanner Queue tab was mounted, backup
 * freshness as a raw date the operator had to reason about, error volume
 * and mail failures not at all.
 *
 * This returns RAW NUMBERS ONLY, the same division of labour
 * /api/v3/admin/queue-status uses: thresholds and the worst-first ordering
 * live in components/admin/features/health-overview-utils.ts, where they get
 * a test. Nothing here needs a new table; every figure comes from a bounded
 * aggregate over a table that already exists.
 *
 * Permission gating is per metric, matching the permission the owning tab
 * already enforces, so a specialist role only sees the rows it could act on.
 * A metric the caller may not read is ABSENT from the payload; a metric
 * whose query failed is present and null, because "cannot answer" and
 * "answered fine" must not render the same way.
 */
export const GET = withErrorHandling(async () => {
  const session = await requireStaff();
  if (!session) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  return NextResponse.json(await readHealth(session.role));
});
