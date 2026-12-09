import { NextResponse } from "next/server";
import { getSession } from "@/lib/auth";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getGettingStarted } from "@/lib/account/getting-started";

/**
 * GET /api/internal/account/getting-started
 *
 * The signed-in account's getting-started checklist, { items: [{ id, done }] }
 * (lib/account/getting-started.ts).
 */
export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  return NextResponse.json({ items: await getGettingStarted(session.userId) });
});
