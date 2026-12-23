import type { AuditEntry } from "@/components/admin/types";
import { listAuditLog } from "@/lib/audit/query";
import { requirePermission } from "@/lib/auth/authorization";
import {
  hasStaffPermission,
  STAFF_PERMISSIONS,
} from "@/lib/auth/permissions-client";
import { atNoonUtc } from "@/lib/ui/first-paint-dates";

export interface AuditShape {
  logs: AuditEntry[];
  totalPages: number;
}

/** The log's first page for its loading picture, behind the permission and
 *  the scope its route applies. */
export async function loadAuditShape(): Promise<AuditShape | null> {
  const staff = await requirePermission(STAFF_PERMISSIONS.VIEW_SYSTEM_EVENTS);
  if (!staff) return null;
  const result = await listAuditLog(
    new URLSearchParams(),
    hasStaffPermission(staff.role, STAFF_PERMISSIONS.VIEW_AUDIT_LOG)
      ? "all"
      : "events",
  );
  if (!result.ok) return null;
  const { logs, totalPages } = result.body;
  return atNoonUtc({ logs, totalPages }) as unknown as AuditShape;
}
