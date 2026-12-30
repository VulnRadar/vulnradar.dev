import { NextRequest, NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parsePagination } from "@/lib/api/pagination";
import { getClientIp } from "@/lib/api/request-utils";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { MAX_REPORT_NOTE } from "@/lib/scanner/scam/report-shared";
import {
  SCAM_REPORT_PAGE_SIZE,
  decideScamReport,
  listScamDecisions,
  listScamReports,
  withdrawScamDecision,
  type Refusal,
} from "@/lib/scanner/scam/reports";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ACTIONS = ["confirm", "clear", "dismiss", "withdraw"] as const;

const REFUSED: Record<Refusal, { status: number; error: string }> = {
  gone: { status: 404, error: "This report or decision no longer exists." },
  alreadyDecided: {
    status: 409,
    error: "Somebody already decided this report.",
  },
  justDecided: {
    status: 409,
    error: "Somebody decided about the same site at the same moment.",
  },
  ownSite: { status: 422, error: "This is this server's own site." },
  notOnePage: {
    status: 422,
    error: "Without the part after the question mark, this is not one page.",
  },
};

function refuse(refusal: Refusal) {
  const { status, error } = REFUSED[refusal];
  return NextResponse.json({ error, refusal }, { status });
}

const forbidden = () =>
  NextResponse.json({ error: "Admin access required." }, { status: 403 });

/**
 * GET /api/internal/admin/scam-reports?view=reports|decisions&q=&page=
 *
 * The open reports, or the decisions that stand. MODERATE_CONTENT, the grant
 * of the Trust & Safety tab beside it.
 */
export const GET = withErrorHandling(async (request: NextRequest) => {
  const staff = await requirePermission(STAFF_PERMISSIONS.MODERATE_CONTENT);
  if (!staff) return forbidden();

  const params = request.nextUrl.searchParams;
  const { page, limit, offset } = parsePagination(params, {
    defaultLimit: SCAM_REPORT_PAGE_SIZE,
    maxLimit: 100,
  });
  const list =
    params.get("view") === "decisions"
      ? await listScamDecisions(
          params.get("q")?.trim().slice(0, 200) || null,
          limit,
          offset,
        )
      : await listScamReports(limit, offset);
  return NextResponse.json({ ...list, page, limit });
});

/**
 * POST /api/internal/admin/scam-reports { action, id, reason? }
 *
 * confirm, clear or dismiss a report, or withdraw a decision. A refusal says
 * why in `refusal` and has changed nothing. The origin check every
 * state-changing API request gets from middleware.ts covers CSRF.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const staff = await requirePermission(STAFF_PERMISSIONS.MODERATE_CONTENT);
  if (!staff) return forbidden();
  const blocked = refuseWhileImpersonating(staff, "Deciding a scam report");
  if (blocked) return blocked;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { id, reason } = parsed.data;
  const action = ACTIONS.find((a) => a === parsed.data.action);
  if (
    !action ||
    typeof id !== "number" ||
    !Number.isSafeInteger(id) ||
    id < 1 ||
    (reason !== undefined &&
      (typeof reason !== "string" || reason.length > MAX_REPORT_NOTE))
  ) {
    return NextResponse.json(
      {
        error: `Send action (${ACTIONS.join(", ")}), id and an optional reason of up to ${MAX_REPORT_NOTE} characters.`,
      },
      { status: 400 },
    );
  }

  if (action === "withdraw") {
    const taken = await withdrawScamDecision(id);
    if (!taken) return refuse("gone");
    await logAction(
      staff.id,
      null,
      "scam_report.withdrawn",
      `Withdrew the decision that ${taken.target} is ${taken.verdict === "scam" ? "a scam" : "cleared"}`,
      await getClientIp(),
    );
    return NextResponse.json({ success: true });
  }

  const outcome = await decideScamReport({
    id,
    action,
    reason: reason?.replaceAll("\u0000", "").trim() || null,
    staffId: staff.id,
  });
  if (!outcome.ok) return refuse(outcome.refusal);

  const ip = await getClientIp();
  const target = outcome.target?.target;
  if (action === "confirm") {
    await logAction(
      staff.id,
      null,
      "scam_report.confirmed",
      `Confirmed ${target} as a scam (report #${id})`,
      ip,
    );
  } else if (action === "clear") {
    await logAction(
      staff.id,
      null,
      "scam_report.cleared",
      `Cleared ${target} (report #${id})`,
      ip,
    );
  } else {
    // Without the link: this log is kept longer than the report is.
    await logAction(
      staff.id,
      null,
      "scam_report.dismissed",
      `Dismissed scam report #${id}`,
      ip,
    );
  }
  return NextResponse.json({ success: true });
});
