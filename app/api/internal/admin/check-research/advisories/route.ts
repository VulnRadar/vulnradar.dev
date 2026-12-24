import { NextResponse } from "next/server";
import { z } from "zod";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parsePagination } from "@/lib/api/pagination";
import {
  auditFacts,
  auditSubject,
  checkView,
} from "@/lib/check-research/admin";
import { CAP_REACHED_NOTE, NO_PROVIDER_NOTE } from "@/lib/check-research/draft";
import { ALREADY_RUNNING, draftAdvisoryNow } from "@/lib/check-research/run";
import { ADVISORY_STATES } from "@/lib/check-research/store";
import { researchCaps } from "@/lib/check-research/worker";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const filterSchema = z.object({
  state: z.enum(ADVISORY_STATES).optional(),
  product: z.string().trim().min(1).max(100).optional(),
  kev: z.enum(["true", "false"]).optional(),
  q: z.string().trim().min(1).max(200).optional(),
});

interface AdvisoryRow {
  source: string;
  advisory_id: string;
  cve_ids: string[];
  ghsa_ids: string[];
  product: string | null;
  ranges: unknown;
  cvss: unknown;
  db_severity: string | null;
  kev_date: string | null;
  cwe: string[];
  published: string | null;
  modified: string | null;
  title: string | null;
  summary: string | null;
  reference_urls: string[];
  state: string;
  state_note: string | null;
  covered_by: string | null;
  fetched_at: string;
  total: string;
}

/**
 * GET /api/internal/admin/check-research/advisories?state=&product=&kev=&q=&page=&limit=
 *
 * The advisories research has read, with what it decided about each: a
 * built-in or instance check covers it, nothing can prove it, it is below the
 * drafting threshold, ready, drafted, skipped or failed. `q` matches the
 * advisory id, a CVE id or the title. Newest first.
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
        error: `state must be one of ${ADVISORY_STATES.join(", ")}, kev true or false, product up to 100 characters and q up to 200.`,
      },
      { status: 400 },
    );
  }
  const { state, product, kev, q } = filter.data;
  const { page, limit, offset } = parsePagination(params);
  const like = q ? `%${q.replace(/[\\%_]/g, "\\$&")}%` : null;
  const { rows } = await pool.query<AdvisoryRow>(
    `SELECT a.source, a.advisory_id, a.cve_ids, a.ghsa_ids, a.product,
            a.ranges, a.cvss, a.db_severity, a.kev_date, a.cwe, a.published,
            a.modified, a.title, a.summary, a.reference_urls, a.state,
            a.state_note, a.covered_by, a.fetched_at,
            count(*) OVER () AS total
       FROM check_research_advisories a
      WHERE ($1::text IS NULL OR a.state = $1)
        AND ($2::text IS NULL OR a.product = $2)
        AND ($3::boolean IS NULL OR (a.kev_date IS NOT NULL) = $3)
        AND ($4::text IS NULL
             OR a.advisory_id ILIKE $4
             OR a.title ILIKE $4
             OR array_to_string(a.cve_ids, ' ') ILIKE $4)
      ORDER BY a.modified DESC NULLS LAST, a.fetched_at DESC
      LIMIT $5 OFFSET $6`,
    [
      state ?? null,
      product ?? null,
      kev === undefined ? null : kev === "true",
      like,
      limit,
      offset,
    ],
  );
  return NextResponse.json({
    advisories: rows.map((a) => ({
      advisoryId: `${a.source}:${a.advisory_id}`,
      source: a.source,
      id: a.advisory_id,
      cveIds: a.cve_ids,
      ghsaIds: a.ghsa_ids,
      product: a.product,
      ranges: a.ranges,
      cvss: a.cvss,
      dbSeverity: a.db_severity,
      kevDate: a.kev_date,
      cwe: a.cwe,
      published: a.published,
      modified: a.modified,
      title: a.title,
      summary: a.summary,
      references: a.reference_urls,
      state: a.state,
      stateNote: a.state_note,
      coveredBy: a.covered_by,
      fetchedAt: a.fetched_at,
    })),
    page,
    limit,
    total: rows.length > 0 ? Number(rows[0].total) : 0,
  });
});

/** "osv:GHSA-..." as the list gives it, or a bare id. */
const draftSchema = z.strictObject({
  advisoryId: z
    .string()
    .trim()
    .regex(/^(?:(nvd|osv):)?[A-Za-z0-9][A-Za-z0-9._:-]{2,119}$/),
});

/**
 * POST /api/internal/admin/check-research/advisories { advisoryId }
 *
 * Drafts one advisory now, below the drafting threshold included. The call
 * counts toward the daily token cap like a run's (429 once it would cross it),
 * and needs this server's AI provider (409 without one, or while a run holds
 * the lock).
 */
export const POST = withErrorHandling(async (request: Request) => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_CHECK_RESEARCH,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }
  const blocked = refuseWhileImpersonating(admin, "Drafting an instance check");
  if (blocked) return blocked;

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const body = draftSchema.safeParse(parsed.data);
  if (!body.success) {
    return NextResponse.json(
      { error: "advisoryId must be an advisory id from the list." },
      { status: 400 },
    );
  }
  const [, source, id] =
    /^(?:(nvd|osv):)?(.+)$/.exec(body.data.advisoryId) ?? [];
  const caps = await researchCaps();
  const result = await draftAdvisoryNow({
    advisoryId: id,
    ...(source ? { source: source as "nvd" | "osv" } : {}),
    actorId: admin.id,
    dailyTokenCap: caps.dailyTokenCap,
  });

  if (!result.ok) {
    if (result.reason === NO_PROVIDER_NOTE) {
      return NextResponse.json(
        { error: "This server has no AI provider configured." },
        { status: 409 },
      );
    }
    if (result.reason === ALREADY_RUNNING) {
      return NextResponse.json(
        { error: "A check research run is going. Try again when it ends." },
        { status: 409 },
      );
    }
    if (result.reason === "advisory not found") {
      return NextResponse.json(
        { error: "That advisory is not in the list." },
        { status: 404 },
      );
    }
    if (result.reason.startsWith("not draftable")) {
      return NextResponse.json({ error: result.reason }, { status: 409 });
    }
    // draftAdvisoryNow logged the cause; its text is not the caller's to read.
    return NextResponse.json(
      { error: "The draft could not be made. The error log has the cause." },
      { status: 500 },
    );
  }

  const { outcome } = result;
  if (outcome.kind === "capped") {
    return NextResponse.json(
      { error: `${CAP_REACHED_NOTE}. Raise the cap or wait.` },
      // shortcut: the cap is a rolling 24 hours, so an hour is a hint, not when room frees; compute it from the oldest run if a client ever retries on it.
      { status: 429, headers: { "Retry-After": "3600" } },
    );
  }
  await logAction(
    admin.id,
    null,
    "check_research.draft_requested",
    outcome.kind === "drafted"
      ? `Drafted ${auditSubject(outcome.row)} from ${body.data.advisoryId}`
      : `Asked for a draft of ${body.data.advisoryId}: ${outcome.kind}`,
    await getClientIp(),
    {
      advisoryId: body.data.advisoryId,
      ...(outcome.kind === "drafted" ? auditFacts(outcome.row) : {}),
    },
  );
  if (outcome.kind === "drafted") {
    return NextResponse.json({
      outcome: "drafted",
      check: checkView(outcome.row),
      gate: outcome.gate,
    });
  }
  return NextResponse.json({
    outcome: outcome.kind,
    reason: "reason" in outcome ? outcome.reason : null,
  });
});
