import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/authorization";
import {
  STAFF_PERMISSIONS,
  hasStaffPermission,
} from "@/lib/auth/permissions-client";
import { withErrorHandling } from "@/lib/api/api-utils";
import { fetchAuditEntry } from "@/lib/audit/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const NOT_FOUND = { error: "Audit entry not found." };

/**
 * GET /api/internal/admin/audit-log/[id]
 *
 * One entry in the list's shape plus sameRequestCount, for a link to a row
 * that is not on the page the panel has loaded. Gated like the list: a staff
 * action on an account is 404 to a caller without VIEW_AUDIT_LOG, the same
 * answer as a row that does not exist. Reading it writes no audit row.
 */
export const GET = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const admin = await requirePermission(STAFF_PERMISSIONS.VIEW_SYSTEM_EVENTS);
    if (!admin) {
      return NextResponse.json(
        { error: "You don't have permission to read the audit log." },
        { status: 403 },
      );
    }
    const { id } = await params;
    // An id the column could never hold is the same answer as a missing row.
    const n = /^\d{1,10}$/.test(id) ? Number(id) : 0;
    if (n < 1 || n > 2147483647) {
      return NextResponse.json(NOT_FOUND, { status: 404 });
    }
    const entry = await fetchAuditEntry(
      n,
      hasStaffPermission(admin.role, STAFF_PERMISSIONS.VIEW_AUDIT_LOG)
        ? "all"
        : "events",
    );
    if (!entry) return NextResponse.json(NOT_FOUND, { status: 404 });
    return NextResponse.json({ entry });
  },
);
