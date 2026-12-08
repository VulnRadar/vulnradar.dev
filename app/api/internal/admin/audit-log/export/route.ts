import { NextRequest, NextResponse } from "next/server";
import pool from "@/lib/database/db";
import { requirePermission, logAction } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { getClientIp } from "@/lib/api/request-utils";
import { APP_SLUG } from "@/lib/config/constants";
import { parseAuditFilters } from "@/lib/audit/filters";
import {
  AUDIT_CSV_HEADER,
  AUDIT_EXPORT_MAX_ROWS,
  auditCsvRow,
  type AuditExportRow,
} from "@/lib/audit/csv";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * How many rows are read from the database at a time.
 *
 * The whole export is never resident in this process at once. It used to be
 * one unbounded SELECT whose rows were then serialised into a single string,
 * so a year of admin history sat twice over in the heap of a single-process
 * server before one byte reached the client, and an admin pressing Export
 * could take the site down for everybody using it.
 */
const EXPORT_BATCH = 500;

/**
 * GET /api/internal/admin/audit-log/export?format=csv|json&<filters>
 *
 * The audit log as a downloadable CSV or JSON file, filtered by the same
 * parameters as the list (lib/audit/filters.ts), so the file holds the rows
 * on screen and not the whole table. With no filter it answers 400 unless the
 * request says scope=all: a casual click used to stream every retained row.
 *
 * Gated on EXPORT_AUDIT_LOG, which only admin and super_admin hold: stricter
 * than VIEW_AUDIT_LOG, since an export is a bigger exposure than a page. The
 * export itself is recorded as an audit action, with its filters.
 */
export async function GET(request: NextRequest) {
  const admin = await requirePermission(STAFF_PERMISSIONS.EXPORT_AUDIT_LOG);
  if (!admin) {
    return NextResponse.json(
      { error: "You don't have permission to export the audit log." },
      { status: 403 },
    );
  }

  const { searchParams } = new URL(request.url);
  const format = searchParams.get("format") === "csv" ? "csv" : "json";
  const filter = parseAuditFilters(searchParams);
  if (!filter.ok) {
    return NextResponse.json({ error: filter.error }, { status: 400 });
  }
  const scopeAll = searchParams.get("scope") === "all";
  if (filter.where === "" && !scopeAll) {
    return NextResponse.json(
      { error: "Choose filters or ask for everything." },
      { status: 400 },
    );
  }
  const ip = await getClientIp();

  /**
   * One page, keyset on the pair the rows are ordered by.
   *
   * Not OFFSET: it re-scans and discards everything already sent, so the last
   * page of a large export is the most expensive one. The pair rather than
   * created_at alone because created_at is not unique, and two actions
   * recorded in the same millisecond straddling a page boundary would
   * otherwise be emitted twice or not at all. Row comparison expresses that in
   * one index-friendly predicate.
   */
  const n = filter.params.length;
  const keyset = `($${n + 1}::timestamptz IS NULL
         OR (al.created_at, al.id) < ($${n + 1}::timestamptz, $${n + 2}::int))`;
  const page = (after: { created_at: string; id: number } | null) =>
    pool.query<AuditExportRow>(
      `SELECT al.id, al.created_at, al.action, al.admin_id,
        au.email as admin_email, au.name as admin_name,
        al.target_user_id, tu.email as target_email, tu.name as target_name,
        al.ip_address, al.details,
        al.actor_kind, al.subsystem, al.severity, al.actor_label,
        al.target_type, al.target_ref, al.request_id, al.metadata
      FROM admin_audit_log al
      LEFT JOIN users au ON al.admin_id = au.id
      LEFT JOIN users tu ON al.target_user_id = tu.id
      ${filter.where ? `${filter.where} AND ${keyset}` : `WHERE ${keyset}`}
      ORDER BY al.created_at DESC, al.id DESC
      LIMIT $${n + 3}`,
      [
        ...filter.params,
        after?.created_at ?? null,
        after?.id ?? null,
        EXPORT_BATCH,
      ],
    );

  let firstPage;
  try {
    // Read the first page before the response starts. Once a chunk is out the
    // status is already 200 and a failure can only be delivered as truncated
    // output, so the one error a caller can actually be told about is this one.
    firstPage = await page(null);
  } catch (error) {
    console.error(
      "[admin/audit-log/export] Failed to export audit log:",
      error,
    );
    return NextResponse.json(
      { error: "Failed to export audit log." },
      { status: 500 },
    );
  }

  const encoder = new TextEncoder();
  let cursor: { created_at: string; id: number } | null = null;
  let pending: typeof firstPage | null = firstPage;
  let sent = 0;
  let finished = false;

  // shortcut: the filters ride in the details sentence because a staff-era
  // action has no metadata schema yet; move them to metadata when
  // lib/admin/audit-actions.ts can declare fields for audit_log_exported.
  const filterNote = scopeAll
    ? "everything"
    : Object.entries(filter.applied)
        .map(([key, value]) => `${key}=${value}`)
        .join(", ");

  /**
   * Recorded when the stream ends rather than before it starts, because until
   * it drains nobody knows how much was actually exported, and the count is
   * the point of the entry: it says how much of the compliance record left the
   * building. A cancelled download logs what had already gone out.
   */
  const record = async () => {
    if (finished) return;
    finished = true;
    await logAction(
      admin.id,
      null,
      "audit_log_exported",
      `Exported ${sent} audit log entr${sent === 1 ? "y" : "ies"} as ${format.toUpperCase()} (${filterNote}).`,
      ip,
    ).catch((err) =>
      console.error(
        "[admin/audit-log/export] Could not record the export:",
        err,
      ),
    );
  };

  const stoppedAtMax = `Export stopped at ${AUDIT_EXPORT_MAX_ROWS} rows. Narrow the filters to export the rest.`;
  const close = async (
    controller: ReadableStreamDefaultController<Uint8Array>,
    truncated: boolean,
  ) => {
    if (truncated) {
      // A trailing marker rather than a silent stop, so a file cut at the cap
      // cannot pass for the whole record.
      controller.enqueue(
        encoder.encode(
          format === "csv"
            ? `\r\n${auditCsvRow({ details: stoppedAtMax })}`
            : `,\n  ${JSON.stringify({ truncated: true, maxRows: AUDIT_EXPORT_MAX_ROWS, message: stoppedAtMax })}`,
        ),
      );
    }
    if (format === "json") controller.enqueue(encoder.encode("\n]\n"));
    controller.close();
    await record();
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(
        encoder.encode(format === "csv" ? `${AUDIT_CSV_HEADER}\r\n` : "[\n"),
      );
    },
    async pull(controller) {
      if (sent >= AUDIT_EXPORT_MAX_ROWS) {
        await close(controller, true);
        return;
      }
      let rows: AuditExportRow[];
      try {
        rows = (pending ?? (await page(cursor))).rows;
      } catch (error) {
        console.error("[admin/audit-log/export] Failed mid-export:", error);
        // Aborts the response rather than closing it cleanly, so the client
        // sees a broken transfer instead of a file that looks complete and is
        // silently missing the rest of the record.
        controller.error(error);
        await record();
        return;
      }
      pending = null;

      if (rows.length === 0) {
        await close(controller, false);
        return;
      }

      rows = rows.slice(0, AUDIT_EXPORT_MAX_ROWS - sent);
      const last = rows[rows.length - 1];
      cursor = {
        created_at: last.created_at as string,
        id: last.id as number,
      };

      if (format === "csv") {
        controller.enqueue(
          encoder.encode(
            (sent === 0 ? "" : "\r\n") + rows.map(auditCsvRow).join("\r\n"),
          ),
        );
      } else {
        // Serialised row by row, so an array of every row never exists. The
        // result is still one valid JSON document.
        const body = rows.map((r) => JSON.stringify(r)).join(",\n  ");
        controller.enqueue(
          encoder.encode((sent === 0 ? "  " : ",\n  ") + body),
        );
      }
      sent += rows.length;
    },
    cancel: record,
  });

  const timestamp = new Date().toISOString().split("T")[0];
  return new NextResponse(stream, {
    status: 200,
    headers: {
      "Content-Type":
        format === "csv"
          ? "text/csv; charset=utf-8"
          : "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="${APP_SLUG}-audit-log-${timestamp}.${format}"`,
      // No Content-Length is known up front now, and buffering a streamed
      // download to compute one would undo the point of streaming it.
      "Cache-Control": "no-store",
    },
  });
}
