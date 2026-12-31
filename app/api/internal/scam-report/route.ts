import { NextRequest, NextResponse } from "next/server";
import {
  ApiResponse,
  readJsonObject,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { burstLimitedResponse } from "@/lib/api/rate-limit-response";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { getSession } from "@/lib/auth";
import { verifyTurnstile } from "@/lib/auth/turnstile";
import { TURNSTILE_ENABLED } from "@/lib/config/constants";
import { isUrlOwnedByUser } from "@/lib/domains/scope";
import { checkRateLimit } from "@/lib/rate-limiting/rate-limit";
import {
  MAX_REPORT_LINK,
  MAX_REPORT_NOTE,
  REPORT_KINDS,
  SCAM_TYPES,
  reportableLink,
} from "@/lib/scanner/scam/report-shared";
import { recordScamReport } from "@/lib/scanner/scam/reports";
import { followable, parseLink } from "@/lib/scanner/scam/trace";

const REPORTS_PER_HOUR = 20;

/** The link to report, or null. A name before the @ is a trick scams use, so
 *  it is dropped rather than refused. */
function readLink(value: unknown): URL | null {
  const url = parseLink(value);
  if (!url) return null;
  url.username = "";
  url.password = "";
  return followable(url) && reportableLink(url).length <= MAX_REPORT_LINK
    ? url
    : null;
}

/** The note, null when there is none, or undefined when it is not usable. */
function readNote(value: unknown): string | null | undefined {
  if (value === undefined || value === null) return null;
  if (typeof value !== "string" || value.length > MAX_REPORT_NOTE) return;
  // Postgres refuses a NUL in text.
  return value.replaceAll("\u0000", "").trim() || null;
}

/**
 * POST /api/internal/scam-report { kind, url, type?, note?, turnstileToken? }
 *
 * "Report as a scam" and "This isn't a scam". Open to anyone, behind the bot
 * check and a limit per visitor. The link is stored and never opened or looked
 * up here. The answer is the same for a new report, a repeated one and one
 * about a site staff already decided on, so it tells nobody what is in the
 * queue. Who sent it is not stored: only whether the account has verified the
 * site's domain.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  const ip = await getClientIp();
  const rl = await checkRateLimit({
    key: `scam_report:${rateLimitIpKey(ip)}`,
    maxAttempts: REPORTS_PER_HOUR,
    windowSeconds: 3600,
  });
  if (!rl.allowed) {
    return burstLimitedResponse(
      rl,
      "Too many reports from this address. Try again later.",
    );
  }

  const parsed = await readJsonObject(request);
  if (!parsed.ok) return parsed.response;
  const { data } = parsed;

  if (TURNSTILE_ENABLED) {
    const captcha = await verifyTurnstile(
      typeof data.turnstileToken === "string" ? data.turnstileToken : null,
      ip,
    );
    if (!captcha.ok) return ApiResponse.error(captcha.error, captcha.status);
  }

  const kind = REPORT_KINDS.find((k) => k === data.kind);
  const url = readLink(data.url);
  const type = kind === "scam" ? SCAM_TYPES.find((t) => t === data.type) : null;
  const note = readNote(data.note);
  if (!kind || !url || type === undefined || note === undefined) {
    return ApiResponse.fail({
      code: "INVALID_REQUEST",
      message:
        "Send kind (scam or not-scam), url (a full web address), type (for a scam) and an optional note of up to 500 characters.",
      status: 400,
      request,
    });
  }

  const session = await getSession();
  await recordScamReport({
    kind,
    url,
    type,
    note,
    fromOwner:
      session !== null &&
      !session.impersonatedBy &&
      (await isUrlOwnedByUser(url.href, session.userId)),
  });
  return NextResponse.json(
    { received: true },
    { headers: { "Cache-Control": "no-store" } },
  );
});
