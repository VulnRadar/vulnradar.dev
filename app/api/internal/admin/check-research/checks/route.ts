import { NextResponse } from "next/server";
import { z } from "zod";
import pool from "@/lib/database/db";
import { requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parsePagination } from "@/lib/api/pagination";
import { checkView } from "@/lib/check-research/admin";
import {
  INSTANCE_CHECK_PROPOSALS,
  INSTANCE_CHECK_STATUSES,
  type InstanceCheckRow,
} from "@/lib/check-research/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const filterSchema = z.object({
  status: z.enum(INSTANCE_CHECK_STATUSES).optional(),
  proposal: z.enum(INSTANCE_CHECK_PROPOSALS).optional(),
});

/**
 * GET /api/internal/admin/check-research/checks?status=&proposal=&page=&limit=
 *
 * Drafts, instance checks and proposals, each with its gate and notice,
 * most recently changed first.
 */
export const GET = withErrorHandling(async (request: Request) => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const params = new URL(request.url).searchParams;
  const filter = filterSchema.safeParse(Object.fromEntries(params));
  if (!filter.success) {
    return NextResponse.json(
      {
        error: `status must be one of ${INSTANCE_CHECK_STATUSES.join(", ")} and proposal one of ${INSTANCE_CHECK_PROPOSALS.join(", ")}.`,
      },
      { status: 400 },
    );
  }
  const { page, limit, offset } = parsePagination(params);
  const { rows } = await pool.query<{ row: InstanceCheckRow; total: string }>(
    `SELECT to_jsonb(t) AS row, count(*) OVER () AS total
       FROM instance_checks t
      WHERE ($1::text IS NULL OR t.status = $1)
        AND ($2::text IS NULL OR t.proposal = $2)
      ORDER BY t.updated_at DESC, t.id DESC
      LIMIT $3 OFFSET $4`,
    [filter.data.status ?? null, filter.data.proposal ?? null, limit, offset],
  );
  return NextResponse.json({
    checks: rows.map((r) => checkView(r.row)),
    page,
    limit,
    total: rows.length > 0 ? Number(rows[0].total) : 0,
  });
});
