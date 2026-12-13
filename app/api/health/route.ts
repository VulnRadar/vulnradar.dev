import { NextResponse } from "next/server";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { burstLimitedResponse } from "@/lib/api/rate-limit-response";
import {
  HEALTH_MAX_AGE_SECONDS,
  HEALTH_RATE_LIMIT,
  healthBody,
} from "@/lib/api/health";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";

/**
 * GET /api/health: public, no sign-in. Which API versions this server speaks
 * and which client releases are current; lib/api/health.ts says what a client
 * does with that and why the server's own versions are not in it.
 *
 * Unversioned on purpose, beside /api/version: a client asks it before it
 * knows which version to call.
 */
export async function GET() {
  // The limiter's write is this route's only database round trip, so it is
  // also the database check. When it fails the answer goes out unlimited and
  // marked degraded: the body is the same for every caller, so there is
  // nothing for a limiter to protect while the database cannot count.
  let databaseOk = true;
  try {
    const ip = await getClientIp();
    const rate = await checkRateLimit({
      key: `api-health:${rateLimitIpKey(ip)}`,
      ...HEALTH_RATE_LIMIT,
    });
    if (!rate.allowed) {
      return burstLimitedResponse(rate, "Too many requests. Please slow down.");
    }
  } catch {
    databaseOk = false;
  }

  return NextResponse.json(healthBody(databaseOk), {
    headers: {
      // A degraded answer is not cached, so recovery shows up on the next call.
      "Cache-Control": databaseOk
        ? `public, max-age=${HEALTH_MAX_AGE_SECONDS}`
        : "no-store",
    },
  });
}
