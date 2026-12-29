import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { runScheduleNow } from "@/lib/scanner/schedule-service";

/** Run one schedule now. 202: the worker does the scan, not this request. */
export const POST = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ scheduleId: string }> },
  ) => {
    const session = await getSession();
    if (!session)
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );

    const queued = await runScheduleNow(
      session.userId,
      (await params).scheduleId,
    );
    if (!queued.ok) {
      return NextResponse.json(
        { error: queued.error },
        { status: queued.status },
      );
    }
    // Imported here because it brings the whole scan engine with it.
    const { startScheduledPass } =
      await import("@/lib/scanner/scheduled-scans-worker");
    startScheduledPass();
    return NextResponse.json({ success: true }, { status: 202 });
  },
);
