import type { NextResponse } from "next/server";

import {
  burstLimitedResponse,
  rateLimitFields,
} from "@/lib/api/rate-limit-response";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { RATE_LIMITS, checkRateLimit } from "@/lib/rate-limiting/rate-limit";

/**
 * Null when the database cannot count: these answers do not depend on the
 * count, so they are still served, without headers for a limit nobody is
 * applying.
 */
async function budgetFor(bucket: string) {
  try {
    return await checkRateLimit({
      key: `${bucket}:${rateLimitIpKey(await getClientIp())}`,
      ...RATE_LIMITS.publicScans,
    });
  } catch {
    return null;
  }
}

/**
 * Serves a public API read under the per-address budget the other anonymous
 * reads have, in a bucket of its own, and says on every answer how much of it
 * is left. The answer must not be cached publicly, since that is per caller.
 */
export async function limitedAnonymousRead(
  bucket: string,
  answer: () => NextResponse | Promise<NextResponse>,
): Promise<NextResponse> {
  const budget = await budgetFor(bucket);
  const refused = budget !== null && !budget.allowed;
  const response = refused
    ? burstLimitedResponse(budget, "Too many requests. Please slow down.")
    : await answer();
  if (refused) response.headers.set("Cache-Control", "no-store");
  if (budget) {
    for (const [name, value] of Object.entries(rateLimitFields(budget)))
      response.headers.set(name, value);
  }
  return response;
}
