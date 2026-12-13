import { NextRequest, NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/authorization";
import {
  STAFF_PERMISSIONS,
  hasStaffPermission,
} from "@/lib/auth/permissions-client";
import { withErrorHandling } from "@/lib/api/api-utils";
import { listAuditLog } from "@/lib/audit/query";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/internal/admin/audit-log
 *
 * The audit log, filtered: who acted (actor), area (subsystem), one event,
 * severity, a person on either side (userId), adminId, targetUserId, a request
 * id, an IP, a search and a time range. One parser (lib/audit/filters.ts)
 * shared with the export, so the file matches the screen.
 *
 * Gated on VIEW_SYSTEM_EVENTS, which every VIEW_AUDIT_LOG role also holds.
 * Without VIEW_AUDIT_LOG (the ops role) the rows, the count and the tiles
 * leave out staff actions on accounts (owner decision D4). Reading the log
 * writes no audit row.
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  const admin = await requirePermission(STAFF_PERMISSIONS.VIEW_SYSTEM_EVENTS);
  if (!admin) {
    return NextResponse.json(
      { error: "You don't have permission to read the audit log." },
      { status: 403 },
    );
  }
  const result = await listAuditLog(
    new URL(request.url).searchParams,
    hasStaffPermission(admin.role, STAFF_PERMISSIONS.VIEW_AUDIT_LOG)
      ? "all"
      : "events",
  );
  if (!result.ok) {
    return NextResponse.json({ error: result.error }, { status: 400 });
  }
  return NextResponse.json(result.body);
});
