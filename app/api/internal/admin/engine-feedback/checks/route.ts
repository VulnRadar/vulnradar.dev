import { NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { logError } from "@/lib/logging/log";
import {
  hasStaffPermission,
  STAFF_PERMISSIONS,
} from "@/lib/auth/permissions-client";
import { getCheckDef } from "@/lib/scanner/registry";
import { getAsyncCheckDef } from "@/lib/scanner/async-check-catalog";
import { getSetting } from "@/lib/config/runtime-config";
import {
  aggregateCheckAccuracy,
  assessCheckAccuracy,
  type CheckAccuracyCounts,
} from "@/lib/scanner/check-accuracy";
import {
  CHECK_OVERRIDE_MAX_DAYS,
  CHECK_OVERRIDE_REASON_MAX,
  isCheckOverrideAction,
  type CheckOverrideAction,
} from "@/lib/scanner/check-override-limits";
import { invalidateCheckOverridesCache } from "@/lib/scanner/check-overrides";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface CheckAccuracyEntry {
  checkId: string;
  title: string;
  category: string | null;
  severity: string | null;
  confirmed: number;
  falsePositive: number;
  notApplicable: number;
  total: number;
  /** 0-100, one decimal place. */
  falsePositiveRate: number;
  flagged: boolean;
  /** Never confirmed, and reported false often enough for its severity. */
  neverConfirmed: boolean;
  /** Severity-weighted Wilson lower bound. The default row order. */
  priority: number;
  /** Rows a person wrote, every verdict, not distinct accounts. */
  humanRows: number;
  /** Rows the AI verifier pre-filled. Shown as the AI's, never scored. */
  aiRows: number;
  /** Hosts only the AI verifier has a verdict on. Not in any count above. */
  aiHosts: number;
  /** Of those, hosts the AI called a false positive. */
  aiFpHosts: number;
  /** The id is one a past release defined and this one does not. */
  retired: boolean;
  /** The admin override in force on this check, or null. */
  override: CheckOverrideEntry | null;
}

export interface CheckOverrideEntry {
  action: CheckOverrideAction;
  reason: string;
  /** ISO timestamp. */
  expiresAt: string;
  /** Name or email of the admin who set it, null once that account is gone. */
  setBy: string | null;
}

interface OverrideRow {
  check_id: string;
  action: CheckOverrideAction;
  reason: string;
  expires_at: Date;
  set_by: string | null;
}

/** A check with an override but no feedback yet still has a row to clear it from. */
const NO_FEEDBACK: CheckAccuracyCounts = {
  confirmed: 0,
  falsePositive: 0,
  notApplicable: 0,
  total: 0,
  users: 0,
  humanUsers: 0,
  humanRows: 0,
  aiRows: 0,
  aiHosts: 0,
  aiFpHosts: 0,
  falsePositiveRate: 0,
  retired: false,
};

/**
 * GET /api/v3/admin/engine-feedback/checks
 *
 * Powers the "Check Accuracy" table on the admin Engine Feedback panel.
 * The underlying aggregation (lib/scanner/check-accuracy.ts) is shared
 * with lib/scanner/adaptive-confidence.ts, which -- unlike this read-only
 * admin view -- DOES apply it automatically, discounting a finding's
 * confidence for a check flagged here as having a real false-positive
 * rate. This route stays a live read, not a cache: the admin panel wants
 * up-to-the-second numbers, not the confidence pass's TTL-cached snapshot.
 *
 * Check definitions come from two registries, not one. Most ids resolve
 * through getCheckDef (lib/scanner/checks-data/*.json), but the async
 * layer builds its findings in code with ids derived from the finding
 * title (`async-<slug>`), which are in no JSON file. Those used to fall
 * through to null and render as "Category: Unknown, Severity: Unknown"
 * for around 25 rows; getAsyncCheckDef resolves them against the catalog
 * those findings are actually built from.
 */
export const GET = withErrorHandling(async () => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_ENGINE_FEEDBACK,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }

  const [thresholdPercent, minSampleSize] = await Promise.all([
    getSetting("ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT"),
    getSetting("ENGINE_FEEDBACK_MIN_SAMPLE_SIZE"),
  ]);

  try {
    const byCheck = await aggregateCheckAccuracy();
    // The boot step that creates this table only warns on failure, so a read
    // that fails leaves the accuracy table working with no overrides on it,
    // as the scan-time read does.
    const overrides = new Map<string, CheckOverrideEntry>();
    try {
      const overrideResult = await pool.query<OverrideRow>(
        `SELECT o.check_id, o.action, o.reason, o.expires_at,
                COALESCE(u.name, u.email) AS set_by
           FROM check_overrides o
           LEFT JOIN users u ON u.id = o.created_by
          WHERE o.expires_at > now()`,
      );
      for (const row of overrideResult.rows) {
        overrides.set(row.check_id, {
          action: row.action,
          reason: row.reason,
          expiresAt: new Date(row.expires_at).toISOString(),
          setBy: row.set_by,
        });
      }
    } catch (overrideError) {
      logError("admin", "failed to read check overrides", overrideError, {
        adminId: admin.id,
      });
    }
    for (const checkId of overrides.keys()) {
      if (!byCheck.has(checkId)) byCheck.set(checkId, NO_FEEDBACK);
    }

    const checks: CheckAccuracyEntry[] = Array.from(byCheck).map(
      ([checkId, counts]) => {
        const def = getCheckDef(checkId) ?? getAsyncCheckDef(checkId);
        const severity = def?.severity ?? null;
        return {
          checkId,
          title: def?.title ?? checkId,
          category: def?.category ?? null,
          severity,
          confirmed: counts.confirmed,
          falsePositive: counts.falsePositive,
          notApplicable: counts.notApplicable,
          total: counts.total,
          falsePositiveRate: counts.falsePositiveRate,
          humanRows: counts.humanRows,
          aiRows: counts.aiRows,
          aiHosts: counts.aiHosts,
          aiFpHosts: counts.aiFpHosts,
          retired: counts.retired,
          override: overrides.get(checkId) ?? null,
          ...assessCheckAccuracy(counts, severity, {
            thresholdPercent,
            minSampleSize,
          }),
        };
      },
    );

    // Priority first, not raw false-positive rate: sorting by rate put
    // every n=1 report at 100% above every check with real evidence
    // behind it. Rate is still a sortable column in the table.
    checks.sort(
      (a, b) =>
        b.priority - a.priority ||
        b.falsePositiveRate - a.falsePositiveRate ||
        b.total - a.total,
    );

    return NextResponse.json({
      checks,
      thresholdPercent,
      minSampleSize,
      canOverride: hasStaffPermission(
        admin.role,
        STAFF_PERMISSIONS.MANAGE_CHECK_OVERRIDES,
      ),
    });
  } catch (error) {
    logError("admin", "failed to aggregate check feedback", error, {
      adminId: admin.id,
    });
    return NextResponse.json(
      { error: "Failed to load check feedback." },
      { status: 500 },
    );
  }
});

function isRegisteredCheck(checkId: string): boolean {
  return Boolean(getCheckDef(checkId) ?? getAsyncCheckDef(checkId));
}

/**
 * PUT /api/internal/admin/engine-feedback/checks
 * { checkId, action: "suppress" | "info", reason, expiresInDays }
 *
 * Hides a check's findings, or shows them as info, for every user of this
 * instance until the expiry. Always expiring (1 to CHECK_OVERRIDE_MAX_DAYS
 * days), always with a reason, always audited. Setting one again on the same
 * check replaces it. Applied at scan time by lib/scanner/check-overrides.ts;
 * scans already stored keep what they found.
 */
export const PUT = withErrorHandling(async (request: Request) => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_CHECK_OVERRIDES,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const refused = refuseWhileImpersonating(admin, "Overriding a check");
  if (refused) return refused;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { checkId, action, reason, expiresInDays } = parsed.data;

  if (typeof checkId !== "string" || !isRegisteredCheck(checkId)) {
    return NextResponse.json(
      { error: "checkId must be a registered check." },
      { status: 400 },
    );
  }
  if (!isCheckOverrideAction(action)) {
    return NextResponse.json(
      { error: 'action must be "suppress" or "info".' },
      { status: 400 },
    );
  }
  const cleanReason = typeof reason === "string" ? reason.trim() : "";
  if (
    cleanReason.length < 1 ||
    cleanReason.length > CHECK_OVERRIDE_REASON_MAX
  ) {
    return NextResponse.json(
      {
        error: `reason must be 1 to ${CHECK_OVERRIDE_REASON_MAX} characters.`,
      },
      { status: 400 },
    );
  }
  if (
    typeof expiresInDays !== "number" ||
    !Number.isInteger(expiresInDays) ||
    expiresInDays < 1 ||
    expiresInDays > CHECK_OVERRIDE_MAX_DAYS
  ) {
    return NextResponse.json(
      {
        error: `expiresInDays must be a whole number from 1 to ${CHECK_OVERRIDE_MAX_DAYS}.`,
      },
      { status: 400 },
    );
  }

  try {
    const result = await pool.query<{ expires_at: Date }>(
      `INSERT INTO check_overrides (check_id, action, reason, expires_at, created_by)
       VALUES ($1, $2, $3, now() + make_interval(days => $4::int), $5)
       ON CONFLICT (check_id) DO UPDATE SET
         action = EXCLUDED.action,
         reason = EXCLUDED.reason,
         expires_at = EXCLUDED.expires_at,
         created_by = EXCLUDED.created_by,
         created_at = now()
       RETURNING expires_at`,
      [checkId, action, cleanReason, expiresInDays, admin.id],
    );
    invalidateCheckOverridesCache();
    const expiresAt = new Date(result.rows[0].expires_at).toISOString();

    // After the change and best effort, as the auto-tag promotion does: the
    // override has committed, so a failed audit write is logged, not a failed
    // override.
    try {
      await logAction(
        admin.id,
        null,
        "engine_feedback.override_set",
        `Set check "${checkId}" to ${action} for everyone until ${expiresAt}. Reason: ${cleanReason}`,
        await getClientIp(),
      );
    } catch (auditError) {
      logError("admin", "failed to audit a check override", auditError, {
        adminId: admin.id,
      });
    }

    return NextResponse.json({ success: true, checkId, action, expiresAt });
  } catch (error) {
    logError("admin", "failed to set a check override", error, {
      adminId: admin.id,
    });
    return NextResponse.json(
      { error: "Failed to set the check override." },
      { status: 500 },
    );
  }
});

/**
 * DELETE /api/internal/admin/engine-feedback/checks
 * { checkId }
 *
 * Clears the override on a check, so its findings are reported as the engine
 * grades them again from the next scan. Audited.
 */
export const DELETE = withErrorHandling(async (request: Request) => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_CHECK_OVERRIDES,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const refused = refuseWhileImpersonating(admin, "Clearing a check override");
  if (refused) return refused;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { checkId } = parsed.data;

  if (typeof checkId !== "string" || checkId.length === 0) {
    return NextResponse.json(
      { error: "checkId is required." },
      { status: 400 },
    );
  }

  try {
    const result = await pool.query<{ action: string }>(
      "DELETE FROM check_overrides WHERE check_id = $1 RETURNING action",
      [checkId],
    );
    if ((result.rowCount ?? 0) === 0) {
      return NextResponse.json(
        { error: "That check has no override." },
        { status: 404 },
      );
    }
    invalidateCheckOverridesCache();

    try {
      await logAction(
        admin.id,
        null,
        "engine_feedback.override_cleared",
        `Cleared the ${result.rows[0].action} override on check "${checkId}"`,
        await getClientIp(),
      );
    } catch (auditError) {
      logError("admin", "failed to audit a check override", auditError, {
        adminId: admin.id,
      });
    }

    return NextResponse.json({ success: true, checkId });
  } catch (error) {
    logError("admin", "failed to clear a check override", error, {
      adminId: admin.id,
    });
    return NextResponse.json(
      { error: "Failed to clear the check override." },
      { status: 500 },
    );
  }
});
