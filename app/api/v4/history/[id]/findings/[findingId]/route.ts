import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import pool from "@/lib/database/db";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { setFindingStatus } from "@/lib/scanner/finding-status";
import { REMEDIATION_STATUSES } from "@/lib/scanner/remediation";

// Strict: `notePublic` is the website's, since a note it opens can be read by
// anyone with a share link, and ignoring it would look like it worked.
const Change = z.strictObject({
  status: z.enum(REMEDIATION_STATUSES),
  note: z.string().max(2000).nullish(),
  assignee: z.string().max(120).nullish(),
  dueAt: z.union([z.iso.date(), z.iso.datetime({ offset: true })]).nullish(),
});

const iso = (value: Date | string | null | undefined) =>
  value ? new Date(value).toISOString() : null;

export const PATCH = versioned(
  "history.updateFinding",
  withErrorHandling(
    async (
      request: NextRequest,
      { params }: { params: Promise<{ id: string; findingId: string }> },
    ) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.FINDING_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const parsed = await readJsonObject(request);
      if (!parsed.ok) return parsed.response;
      const change = Change.safeParse(parsed.data);
      if (!change.success) {
        const [issue] = change.error.issues;
        return ApiResponse.fail({
          message: [issue.path.join("."), issue.message]
            .filter(Boolean)
            .join(": "),
          status: 400,
          request,
        });
      }

      // Kept by finding and address, so a made-up id would be stored and
      // never shown. It has to be one this scan reported.
      const { id, findingId } = await params;
      const noSuchFinding = () =>
        ApiResponse.fail({
          code: "SCAN_NOT_FOUND",
          message: "No such finding on a scan of yours.",
          status: 404,
          request,
        });
      // Postgres refuses a zero byte in text, which came back as a 500.
      if (`${id}${findingId}`.includes("\0")) return noSuchFinding();
      const scan = await pool.query<{ url: string }>(
        `SELECT url FROM scan_history
          WHERE public_id = $1 AND user_id = $2
            AND findings @> jsonb_build_array(jsonb_build_object('id', $3::text))`,
        [id, caller.userId, findingId],
      );
      if (scan.rows.length === 0) {
        return noSuchFinding();
      }

      const row = await setFindingStatus(
        caller.userId,
        findingId,
        scan.rows[0].url,
        change.data,
      );
      return completeCall(
        caller,
        NextResponse.json({
          findingId,
          status: row?.status ?? "open",
          note: row?.note ?? null,
          assignee: row?.assignee ?? null,
          dueAt: iso(row?.due_at),
          updatedAt: iso(row?.updated_at),
        }),
      );
    },
  ),
);
