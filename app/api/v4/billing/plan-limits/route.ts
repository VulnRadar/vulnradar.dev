import { NextResponse } from "next/server";

import { limitedAnonymousRead } from "@/lib/api/anonymous-read";
import { versioned } from "@/lib/api/v4/wrap";
import { getAllPlanLimits } from "@/lib/billing/plan-limits";

/**
 * What each plan includes, for API clients. No key: these are the numbers the
 * pricing page prints. The site itself reads the internal twin of this route.
 */
export const GET = versioned("planLimits.list", async (_request: Request) =>
  limitedAnonymousRead("plan-limits", async () =>
    NextResponse.json(await getAllPlanLimits(), {
      headers: { "Cache-Control": "private, max-age=60" },
    }),
  ),
);
