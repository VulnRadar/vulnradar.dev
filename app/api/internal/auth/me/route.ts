import { type NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { meForSession } from "@/lib/auth/me";

// The web app's read of the signed-in account. It never reads Authorization:
// an API key asks GET /api/v4/auth/me, and middleware drops the header before
// any internal route runs, so a stray key can no longer pick the branch.
export const GET = withErrorHandling(async (_request: NextRequest) =>
  meForSession(),
);
