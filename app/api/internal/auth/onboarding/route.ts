import { NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";

export const POST = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );
  }

  await pool.query(
    "UPDATE users SET onboarding_completed = true WHERE id = $1",
    [session.userId],
  );

  return NextResponse.json({ success: true });
});

export const DELETE = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) {
    return NextResponse.json(
      { error: ERROR_MESSAGES.UNAUTHORIZED },
      { status: 401 },
    );
  }

  await pool.query(
    "UPDATE users SET onboarding_completed = false WHERE id = $1",
    [session.userId],
  );

  return NextResponse.json({ success: true });
});
