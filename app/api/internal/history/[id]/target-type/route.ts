import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";
import { applyTargetType } from "@/lib/scanner/recompute-scan-score";
import {
  CHOOSABLE_TARGET_TYPES,
  isChoosableTargetType,
} from "@/lib/scanner/target-type-choice";

const notFound = () =>
  NextResponse.json({ error: "Scan not found" }, { status: 404 });

/**
 * Change a finished scan's target type and regrade it from the findings it
 * already has, for when the classifier got it wrong. No new scan, no quota.
 *
 * Access is the history detail's write rule through the same helper: the
 * owner, or a member of a team the scan is shared with whose role may edit
 * it. Anyone who cannot read the scan gets the same 404 as a scan that does
 * not exist, so a foreign id never confirms itself.
 *
 * No audit row: it is the person's own scan, like a note or a tag, and
 * neither of those records one. There is no per-scan activity feed either.
 */
export const PATCH = withErrorHandling(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );
    }

    const read = await readJsonObject(request);
    if (!read.ok) return read.response;
    const { targetType } = read.data;
    if (!isChoosableTargetType(targetType)) {
      // auto is a choice before a scan only: afterwards the classifier's
      // answer is already on the scan, and picking it again restores it.
      return NextResponse.json(
        {
          error: `targetType must be one of: ${CHOOSABLE_TARGET_TYPES.join(", ")}.`,
        },
        { status: 400 },
      );
    }

    const { id } = await params;
    const scan = await resolveScanRow(id);
    if (!scan) return notFound();

    const access = await getScanResourceAccess(session.userId, scan);
    if (!access.canRead) return notFound();
    if (!access.canWrite) {
      return NextResponse.json(
        { error: "You do not have permission to modify this scan." },
        { status: 403 },
      );
    }

    if (scan.status === "pending" || scan.status === "running") {
      return NextResponse.json(
        {
          error:
            "This scan is still running. Change its type once it finishes.",
        },
        { status: 409 },
      );
    }
    if (scan.status === "failed") {
      return NextResponse.json(
        { error: "This scan did not finish, so it has no result to regrade." },
        { status: 409 },
      );
    }

    // The owner's id, not the caller's: access was decided above, and the
    // scan is graded with its owner's false-positive marks, as every other
    // regrade of it is.
    const applied = await applyTargetType(scan.id, targetType, scan.user_id);
    if (!applied) return notFound();

    const { rows } = await pool.query<{
      summary: unknown;
      findings_count: number;
      site_grade: string | null;
    }>(
      `SELECT summary, findings_count, result_meta->>'siteGrade' AS site_grade
         FROM scan_history WHERE id = $1`,
      [scan.id],
    );
    if (rows.length === 0) return notFound();

    return NextResponse.json({
      targetType,
      siteGrade: rows[0].site_grade,
      summary: rows[0].summary,
      findingsCount: rows[0].findings_count,
      skippedCategories: applied.notRun,
    });
  },
);
