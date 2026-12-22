import { NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parsePagination } from "@/lib/api/pagination";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RunRow {
  id: string;
  trigger: string;
  started_by: string | null;
  started_at: string;
  finished_at: string | null;
  status: string;
  sources: unknown;
  advisories_seen: number;
  drafts_created: number;
  proposals_created: number;
  tokens_used: number;
  error: string | null;
  total: string;
}

/**
 * GET /api/internal/admin/check-research/runs?page=&limit=
 *
 * The research run log, newest first: what each run read, drafted and spent,
 * and which sources failed.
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
  const { page, limit, offset } = parsePagination(
    new URL(request.url).searchParams,
  );
  const { rows } = await pool.query<RunRow>(
    `SELECT r.id, r.trigger, COALESCE(u.name, u.email) AS started_by,
            r.started_at, r.finished_at, r.status, r.sources,
            r.advisories_seen, r.drafts_created, r.proposals_created,
            r.tokens_used, r.error, count(*) OVER () AS total
       FROM check_research_runs r
       LEFT JOIN users u ON u.id = r.started_by
      ORDER BY r.id DESC
      LIMIT $1 OFFSET $2`,
    [limit, offset],
  );
  return NextResponse.json({
    runs: rows.map((r) => ({
      id: Number(r.id),
      trigger: r.trigger,
      startedBy: r.started_by,
      startedAt: r.started_at,
      finishedAt: r.finished_at,
      status: r.status,
      sources: r.sources,
      advisoriesSeen: r.advisories_seen,
      draftsCreated: r.drafts_created,
      proposalsCreated: r.proposals_created,
      tokensUsed: r.tokens_used,
      error: r.error,
    })),
    page,
    limit,
    total: rows.length > 0 ? Number(rows[0].total) : 0,
  });
});
