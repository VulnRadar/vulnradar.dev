import { NextResponse, type NextRequest } from "next/server";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import {
  authenticateHistoryCaller,
  completeCall,
  missingScope,
} from "@/lib/history/caller";
import { listSchedules } from "@/lib/scanner/list-schedules";
import { publicSchedule } from "@/lib/scanner/public-schedule";
import { createSchedule } from "@/lib/scanner/schedule-service";

export const GET = versioned(
  "schedules.list",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.SCHEDULE_READ,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const rows = await listSchedules(caller.userId);
    return completeCall(
      caller,
      NextResponse.json({
        schedules: rows.map((row) => publicSchedule(row, caller.userId)),
      }),
    );
  }),
);

export const POST = versioned(
  "schedules.create",
  withErrorHandling(async (request: NextRequest) => {
    const authenticated = await authenticateHistoryCaller(
      request,
      API_KEY_SCOPES.SCHEDULE_WRITE,
    );
    if (!authenticated.ok) return authenticated.response;
    const { caller } = authenticated;

    const parsed = await readJsonObject(request);
    if (!parsed.ok) return parsed.response;
    // `watch` is the website's one-click button, which ignores every option.
    const { watch: _watch, ...body } = parsed.data;
    // It deletes scans on every run, so making it does what deleting one does.
    if (body.keepLatestOnly === true) {
      const refusal = missingScope(caller, API_KEY_SCOPES.SCAN_DELETE, request);
      if (refusal) return refusal;
    }
    // It spends AI allowance and credits on every run, as /scan/verify does.
    if (body.aiReview === true) {
      const refusal = missingScope(caller, API_KEY_SCOPES.SCAN_WRITE, request);
      if (refusal) return refusal;
    }

    const made = await createSchedule(caller, body, request);
    if (!made.ok) {
      return ApiResponse.fail({
        message: made.error,
        status: made.status,
        request,
      });
    }
    return completeCall(
      caller,
      NextResponse.json(publicSchedule(made.row, caller.userId), {
        status: made.status,
      }),
    );
  }),
);
