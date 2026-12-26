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
import { publicSchedule } from "@/lib/scanner/public-schedule";
import {
  deleteSchedule,
  updateSchedule,
  type ScheduleFailure,
} from "@/lib/scanner/schedule-service";

type ScheduleContext = { params: Promise<{ scheduleId: string }> };

const refused = (request: Request, { error, status }: ScheduleFailure) =>
  ApiResponse.fail({ message: error, status, request });

export const PATCH = versioned(
  "schedules.update",
  withErrorHandling(
    async (request: NextRequest, { params }: ScheduleContext) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.SCHEDULE_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const parsed = await readJsonObject(request);
      if (!parsed.ok) return parsed.response;
      // Who else can see and pause a schedule is decided on the website.
      if ("teamId" in parsed.data) {
        return refused(request, {
          ok: false,
          status: 400,
          error: "A schedule's team can only be changed on the website.",
        });
      }
      // It deletes scans on every run, so making it does what deleting one does.
      if (parsed.data.keepLatestOnly === true) {
        const refusal = missingScope(
          caller,
          API_KEY_SCOPES.SCAN_DELETE,
          request,
        );
        if (refusal) return refusal;
      }
      // It spends AI allowance and credits on every run, as /scan/verify does.
      if (parsed.data.aiReview === true) {
        const refusal = missingScope(
          caller,
          API_KEY_SCOPES.SCAN_WRITE,
          request,
        );
        if (refusal) return refusal;
      }

      const { scheduleId } = await params;
      const saved = await updateSchedule(caller, {
        ...parsed.data,
        id: scheduleId,
      });
      if (!saved.ok) return refused(request, saved);
      return completeCall(
        caller,
        NextResponse.json(publicSchedule(saved.row, caller.userId)),
      );
    },
  ),
);

export const DELETE = versioned(
  "schedules.delete",
  withErrorHandling(
    async (request: NextRequest, { params }: ScheduleContext) => {
      const authenticated = await authenticateHistoryCaller(
        request,
        API_KEY_SCOPES.SCHEDULE_WRITE,
      );
      if (!authenticated.ok) return authenticated.response;
      const { caller } = authenticated;

      const { scheduleId } = await params;
      const deleted = await deleteSchedule(caller, scheduleId, request);
      if (!deleted.ok) return refused(request, deleted);
      if (!deleted.found) {
        return refused(request, {
          ok: false,
          status: 404,
          error: "Schedule not found",
        });
      }
      return completeCall(
        caller,
        NextResponse.json({ success: true, message: "Schedule deleted." }),
      );
    },
  ),
);
