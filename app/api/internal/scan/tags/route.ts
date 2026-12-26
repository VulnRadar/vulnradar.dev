import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { changeScanTag } from "@/lib/tags/change-scan-tag";

// Get all tags for the user (auto and user-added alike -- both are valid
// values to filter scan history by, see app/history/page.tsx's tag filter).
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  const result = await pool.query(
    "SELECT DISTINCT tag FROM scan_tags WHERE user_id = $1 ORDER BY tag",
    [session.userId],
  );
  return NextResponse.json({ tags: result.rows.map((r) => r.tag) });
});

export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session)
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );

  // A body that is not a JSON object is the client's mistake, so it is a 400,
  // not the TypeError a destructured null or array would have thrown.
  return changeScanTag(session.userId, () => readJsonObject(request));
});
