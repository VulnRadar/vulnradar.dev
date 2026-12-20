import { NextResponse } from "next/server";
import { z } from "zod";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import {
  applyCheckAction,
  auditFacts,
  auditSubject,
  auditValue,
  CHECK_ACTIONS,
  type CheckAction,
  checkEditSchema,
  checkView,
  editCheck,
  parseRowId,
  type Refusal,
} from "@/lib/check-research/admin";
import {
  deleteInstanceCheck,
  type InstanceCheckRow,
} from "@/lib/check-research/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Params = { params: Promise<{ id: string }> };

const bodySchema = z.union([
  z.strictObject({ action: z.enum(CHECK_ACTIONS) }),
  z.strictObject({ edit: checkEditSchema }),
]);

const NOT_FOUND = { error: "Instance check not found." };

async function loadRow(id: number): Promise<InstanceCheckRow | null> {
  const { rows } = await pool.query<{ row: InstanceCheckRow }>(
    "SELECT to_jsonb(t) AS row FROM instance_checks t WHERE id = $1",
    [id],
  );
  return rows[0]?.row ?? null;
}

function refused(result: Refusal | { status: 400; error: string }) {
  const { status, error } = result;
  return NextResponse.json(
    {
      error,
      ...("current" in result && result.current
        ? { status: result.current }
        : {}),
      ...("refusals" in result && result.refusals
        ? { refusals: result.refusals }
        : {}),
    },
    { status },
  );
}

/** One audit row for a move that landed, each name a literal the audit tests read. */
async function auditMove(
  adminId: number,
  action: CheckAction,
  row: InstanceCheckRow,
): Promise<void> {
  const subject = auditSubject(row);
  const facts = auditFacts(row);
  const ip = await getClientIp();
  switch (action) {
    case "approve": {
      // An update or retire proposal changes its target at once, so the row
      // names the target: the proposal row can be deleted later.
      const target =
        (row.proposal === "update" || row.proposal === "retire") &&
        row.target_check_id
          ? row.target_check_id
          : null;
      return logAction(
        adminId,
        null,
        "check_research.approved",
        target
          ? `Approved ${subject}, which ${row.proposal === "retire" ? "turned off" : "replaced"} ${target}`
          : `Approved ${subject}`,
        ip,
        target ? { ...facts, targetCheckId: target } : facts,
      );
    }
    case "enable":
      return logAction(
        adminId,
        null,
        "check_research.enabled",
        `Enabled ${subject} for every scan on this server`,
        ip,
        facts,
      );
    case "disable":
      return logAction(
        adminId,
        null,
        "check_research.disabled",
        `Disabled ${subject}`,
        ip,
        facts,
      );
    case "reject":
      return logAction(
        adminId,
        null,
        "check_research.rejected",
        `Rejected ${subject}`,
        ip,
        facts,
      );
  }
}

/**
 * PATCH /api/internal/admin/check-research/checks/[id]
 * { action: "approve" | "enable" | "disable" | "reject" } or
 * { edit: { title, description, riskImpact, explanation, fixSteps, severity, references } }
 *
 * A move the store refuses answers 409 with the row's status; enabling
 * before the gate has passed for the definition as it is now answers 422
 * with the gate's refusals. Every change that lands is one audit row.
 */
export const PATCH = withErrorHandling(
  async (request: Request, { params }: Params) => {
    const admin = await requirePermission(
      STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
    );
    if (!admin) {
      return NextResponse.json(
        { error: "Admin access required." },
        { status: 403 },
      );
    }
    const blocked = refuseWhileImpersonating(
      admin,
      "Changing an instance check",
    );
    if (blocked) return blocked;

    const id = parseRowId((await params).id);
    if (id === null) {
      return NextResponse.json(
        { error: "The id must be a whole number." },
        { status: 400 },
      );
    }
    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    const body = bodySchema.safeParse(parsed.data);
    if (!body.success) {
      return NextResponse.json(
        {
          error: `Send { action: ${CHECK_ACTIONS.join(" | ")} } or { edit } with only title, description, riskImpact, explanation, fixSteps, severity and references.`,
        },
        { status: 400 },
      );
    }

    const row = await loadRow(id);
    if (!row) return NextResponse.json(NOT_FOUND, { status: 404 });

    if ("action" in body.data) {
      const { action } = body.data;
      const result = await applyCheckAction(row, action, admin.id);
      if (!result.ok) return refused(result);
      await auditMove(admin.id, action, row);
      return NextResponse.json({ check: checkView(result.change.after) });
    }

    const result = await editCheck(row, body.data.edit);
    if (!result.ok) return refused(result);
    const after = result.change.after;
    const definition = after.definition as Record<string, unknown>;
    await logAction(
      admin.id,
      null,
      "check_research.edited",
      `Edited ${auditSubject(row)}: ${result.fields
        .map((f) => `${f} "${auditValue(definition[f])}"`)
        .join(", ")}`,
      await getClientIp(),
      { ...auditFacts(row), fields: result.fields },
    );
    return NextResponse.json({ check: checkView(after), gate: result.gate });
  },
);

/**
 * DELETE /api/internal/admin/check-research/checks/[id]
 *
 * Removes the row in any status. The audit rows that name it stay.
 */
export const DELETE = withErrorHandling(
  async (_request: Request, { params }: Params) => {
    const admin = await requirePermission(
      STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
    );
    if (!admin) {
      return NextResponse.json(
        { error: "Admin access required." },
        { status: 403 },
      );
    }
    const blocked = refuseWhileImpersonating(
      admin,
      "Deleting an instance check",
    );
    if (blocked) return blocked;

    const id = parseRowId((await params).id);
    if (id === null) {
      return NextResponse.json(
        { error: "The id must be a whole number." },
        { status: 400 },
      );
    }
    const row = await deleteInstanceCheck(id);
    if (!row) return NextResponse.json(NOT_FOUND, { status: 404 });
    await logAction(
      admin.id,
      null,
      "check_research.deleted",
      `Deleted the ${row.status} instance check ${auditSubject(row)}`,
      await getClientIp(),
      auditFacts(row),
    );
    return NextResponse.json({ deleted: Number(row.id) });
  },
);
