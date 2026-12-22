import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { logError } from "@/lib/logging/log";
import { loadActiveNotifications } from "@/lib/notifications/active-notifications";

export const GET = withErrorHandling(async () => {
  try {
    // Named envelope, like every other collection route. The client already
    // accepted both shapes, so this needed no coordinated change there.
    return NextResponse.json({
      notifications: await loadActiveNotifications(),
    });
  } catch (error) {
    logError("notifications", "failed to fetch active notifications", error);
    return NextResponse.json(
      { error: "Failed to fetch notifications" },
      { status: 500 },
    );
  }
});
