import { requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import pool from "@/lib/database/db";

/** Every account, for the directory's loading picture: how many rows its first
 *  page has and whether pages follow. Null for a role that may not list them. */
export async function loadUserCount(): Promise<number | null> {
  if (!(await requirePermission(STAFF_PERMISSIONS.VIEW_USERS))) return null;
  const { rows } = await pool.query<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM users",
  );
  return rows[0]?.count ?? null;
}
