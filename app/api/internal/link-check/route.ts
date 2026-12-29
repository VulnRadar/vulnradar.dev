import { NextRequest, NextResponse } from "next/server";
import { scanningPausedResponse } from "@/lib/admin/service-state";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { burstLimitedResponse } from "@/lib/api/rate-limit-response";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { verifyTurnstile } from "@/lib/auth/turnstile";
import { TURNSTILE_ENABLED } from "@/lib/config/constants";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import { checkLinkTargetLimit } from "@/lib/rate-limiting/target-limits";
import { checkAccessRules } from "@/lib/scanner/access-rules";
import { HAS_SCHEME } from "@/lib/scanner/scan-identity";
import { checkLink } from "@/lib/scanner/scam/check";
import { followable } from "@/lib/scanner/scam/trace";

const LINK_CHECKS_PER_HOUR = 20;

function readLink(value: unknown): URL | null {
  if (typeof value !== "string") return null;
  const typed = value.trim();
  const full = HAS_SCHEME.test(typed) ? typed : `https://${typed}`;
  if (typed === "" || !URL.canParse(full)) return null;
  const url = new URL(full);
  return followable(url) ? url : null;
}

/**
 * POST /api/internal/link-check { url, turnstileToken? }
 *
 * The Link Checker page's box: where a link goes and which scam signs it
 * shows. Open to anyone, so it is bounded per visitor and per site, behind
 * the bot check and the same block lists as a scan. People paste private
 * links with a token in them: the link is never stored, logged or sent back
 * whole, which is also why it travels in the body and not in an address.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const paused = await scanningPausedResponse();
  if (paused) return paused;

  const ip = await getClientIp();
  const rl = await checkRateLimit({
    key: `link_check:${rateLimitIpKey(ip)}`,
    maxAttempts: LINK_CHECKS_PER_HOUR,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return burstLimitedResponse(
      rl,
      "Too many link checks from this address. Try again later.",
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;

  if (TURNSTILE_ENABLED) {
    const { turnstileToken } = parsed.data;
    const captcha = await verifyTurnstile(
      typeof turnstileToken === "string" ? turnstileToken : null,
      ip,
    );
    if (!captcha.ok) return ApiResponse.error(captcha.error, captcha.status);
  }

  const url = readLink(parsed.data.url);
  if (!url) {
    return ApiResponse.fail({
      code: "INVALID_REQUEST",
      message: "Enter a web address that starts with http:// or https://.",
      status: 400,
      request,
    });
  }

  const target = await checkLinkTargetLimit(url.href, rateLimitIpKey(ip));
  if (!target.allowed) {
    return burstLimitedResponse(
      target,
      "This site has been checked too many times in the last hour. Try again later.",
      { code: "TARGET_RATE_LIMIT" },
    );
  }

  const result = await checkLink(
    url,
    async (hop) => (await checkAccessRules(hop.href)).allowed,
  );
  return NextResponse.json(result, {
    headers: { "Cache-Control": "no-store" },
  });
});
