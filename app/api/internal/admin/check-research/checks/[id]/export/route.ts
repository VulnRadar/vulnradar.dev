import { NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { withErrorHandling } from "@/lib/api/api-utils";
import {
  auditFacts,
  auditSubject,
  parseRowId,
} from "@/lib/check-research/admin";
import { exportUpstream } from "@/lib/check-research/export";
import type { InstanceCheckRow } from "@/lib/check-research/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/internal/admin/check-research/checks/[id]/export
 *
 * The text to propose one check upstream: the pack entry, its corpus files
 * and a pull request title and body, for an approved or enabled instance
 * check or an upstream proposal (409 otherwise). Text only: the server never
 * writes to GitHub or runs git; the admin copies it.
 */
export const GET = withErrorHandling(
  async (
    _request: Request,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const admin = await requirePermission(
      STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
    );
    if (!admin) {
      return NextResponse.json(
        { error: "Admin access required." },
        { status: 403 },
      );
    }
    const id = parseRowId((await params).id);
    if (id === null) {
      return NextResponse.json(
        { error: "The id must be a whole number." },
        { status: 400 },
      );
    }
    const { rows } = await pool.query<{ row: InstanceCheckRow }>(
      "SELECT to_jsonb(t) AS row FROM instance_checks t WHERE id = $1",
      [id],
    );
    const row = rows[0]?.row;
    if (!row) {
      return NextResponse.json(
        { error: "Instance check not found." },
        { status: 404 },
      );
    }
    const result = exportUpstream(row);
    if (!result.ok) {
      return NextResponse.json(
        { error: result.reason, status: row.status },
        { status: 409 },
      );
    }
    await logAction(
      admin.id,
      null,
      "check_research.exported",
      `Exported ${auditSubject(row)} as ${result.export.checkId}`,
      await getClientIp(),
      auditFacts(row),
    );
    return NextResponse.json({ export: result.export });
  },
);
