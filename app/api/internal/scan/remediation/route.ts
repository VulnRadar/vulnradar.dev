import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { z } from "zod";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { setFindingStatus } from "@/lib/scanner/finding-status";
import { REMEDIATION_STATUSES } from "@/lib/scanner/remediation";

/** Rows returned per request. Named so the response can report it. */
const REMEDIATION_LIST_LIMIT = 500;

/**
 * Per-finding remediation status (the owner's own "what have I done about
 * it" tracking), keyed on (user_id, finding_id, finding_url) so it survives
 * across rescans of the same target -- finding_id is the stable
 * `<checkId>--<hash>` id from generateId (lib/scanner/_helpers.ts). Distinct
 * from app/api/v3/scan/feedback/route.ts, which records an accuracy verdict
 * that feeds the global confidence model; this never touches that.
 *
 * Auth/validation mirror the feedback route: session-gated, zod-validated,
 * status checked against the allow-list. Only route handlers are exported
 * from this file (the shared status constants/types live in
 * lib/scanner/remediation.ts) so `next build` stays happy.
 */

const SetSchema = z.object({
  findingId: z.string().min(1).max(200),
  findingUrl: z.string().url().max(2048),
  status: z.enum(REMEDIATION_STATUSES),
  // Presence decides whether a column is written: left out keeps the stored
  // value, null clears it. See setFindingStatus.
  note: z.string().max(2000).nullish(),
  // Show the note on shared reports. A body that sends a new note without
  // saying so gets a private one, whatever the old note was.
  notePublic: z.boolean().optional(),
  assignee: z.string().max(120).nullish(),
  // A target/SLA date (from a date input, so "2026-09-01", or a full ISO
  // datetime). null clears it. Parseability is checked by setFindingStatus so a
  // junk string becomes null rather than a DB error.
  dueAt: z.string().max(40).nullish(),
});

/** Shared "table not migrated yet" -> 503, matching the feedback route. */
function tableMissingResponse(err: unknown): NextResponse | null {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes("finding_remediation")) {
    return NextResponse.json(
      {
        error:
          "Remediation table not yet migrated. Run: node scripts/migrate/migrate.mjs up",
      },
      { status: 503 },
    );
  }
  return null;
}

export const POST = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const parsedBody = await readJsonObject(req);
  if (!parsedBody.ok) return parsedBody.response;

  const result = SetSchema.safeParse(parsedBody.data);
  if (!result.success) {
    return NextResponse.json(
      { error: "Invalid request", details: result.error.flatten() },
      { status: 400 },
    );
  }

  const { findingId, findingUrl, ...change } = result.data;
  try {
    const row = await setFindingStatus(
      session.userId,
      findingId,
      findingUrl,
      change,
    );
    return NextResponse.json(
      row === null
        ? { ok: true, status: "open" }
        : { ok: true, remediation: row },
    );
  } catch (err: unknown) {
    const migrated = tableMissingResponse(err);
    if (migrated) return migrated;
    console.error("[scan/remediation] POST error:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
});

export const DELETE = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const findingUrl = url.searchParams.get("url");
  const findingId = url.searchParams.get("findingId");
  if (!findingUrl || !findingId) {
    return NextResponse.json(
      { error: "url and findingId are required" },
      { status: 400 },
    );
  }

  try {
    await pool.query(
      `DELETE FROM finding_remediation
        WHERE user_id = $1 AND finding_id = $2 AND finding_url = $3`,
      [session.userId, findingId, findingUrl],
    );
    return NextResponse.json({ ok: true, status: "open" });
  } catch (err: unknown) {
    const migrated = tableMissingResponse(err);
    if (migrated) return migrated;
    console.error("[scan/remediation] DELETE error:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
});

export const GET = withErrorHandling(async (req: NextRequest) => {
  const session = await getSession();
  if (!session?.userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const url = new URL(req.url);
  const findingUrl = url.searchParams.get("url");
  const findingId = url.searchParams.get("findingId");

  try {
    const rows = await pool.query(
      `SELECT finding_id, status, note, note_public, assignee, due_at, updated_at
         FROM finding_remediation
        WHERE user_id = $1
          AND ($2::text IS NULL OR finding_url = $2)
          AND ($3::text IS NULL OR finding_id = $3)
        ORDER BY updated_at DESC
        LIMIT $4`,
      // One more than the page, so a full page that is also the last one is
      // not reported as cut short: only a row past the limit proves there is
      // more.
      [session.userId, findingUrl, findingId, REMEDIATION_LIST_LIMIT + 1],
    );
    const truncated = rows.rows.length > REMEDIATION_LIST_LIMIT;
    // Reported rather than silently applied (AUDIT-014#magic-20): triage
    // state that stops at 500 rows with no indication reads as "there is
    // nothing more", which is the opposite of what a truncation means.
    return NextResponse.json({
      remediation: truncated
        ? rows.rows.slice(0, REMEDIATION_LIST_LIMIT)
        : rows.rows,
      limit: REMEDIATION_LIST_LIMIT,
      truncated,
    });
  } catch (err: unknown) {
    const migrated = tableMissingResponse(err);
    if (migrated) return migrated;
    console.error("[scan/remediation] GET error:", err);
    return NextResponse.json({ error: "Internal error" }, { status: 500 });
  }
});
