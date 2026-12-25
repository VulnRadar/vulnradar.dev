import { NextRequest, NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { listSchedules } from "@/lib/scanner/list-schedules";
import {
  createSchedule,
  deleteSchedule,
  updateSchedule,
  type ScheduleFailure,
} from "@/lib/scanner/schedule-service";

const unauthorized = () =>
  NextResponse.json({ error: ERROR_MESSAGES.UNAUTHORIZED }, { status: 401 });

const refused = ({ error, status, reason }: ScheduleFailure) =>
  NextResponse.json({ error, ...(reason && { reason }) }, { status });

export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) return unauthorized();

  const schedules = await listSchedules(session.userId);
  // Named-key envelope, matching every other collection endpoint
  // ({ shares }, { teams }, { tickets }, ...). This used to return the bare
  // array, which is the one shape that can never gain a sibling field: no
  // total, no truncation flag, no pagination, without breaking every caller.
  // app/profile/page.tsx already reads either shape.
  return NextResponse.json({ schedules });
});

export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) return unauthorized();
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const made = await createSchedule(session, parsed.data, request);
  if (!made.ok) return refused(made);
  return NextResponse.json(
    made.existing ? { schedule: made.row, existing: true } : made.row,
    { status: made.status },
  );
});

export const PATCH = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) return unauthorized();
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const saved = await updateSchedule(session, parsed.data);
  return saved.ok ? NextResponse.json(saved.row) : refused(saved);
});

export const DELETE = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) return unauthorized();
  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  const deleted = await deleteSchedule(session, parsed.data.id, request);
  // One answer for deleted and never there: a stranger must not learn that an
  // id belongs to somebody else.
  return deleted.ok ? NextResponse.json({ success: true }) : refused(deleted);
});
