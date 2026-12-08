import { NextResponse } from "next/server";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { getClientIp } from "@/lib/api/request-utils";
import { parsePagination } from "@/lib/api/pagination";
import { listApiKeysByVersionUsage } from "@/lib/api/api-keys";
import { logAction, requirePermission } from "@/lib/auth/authorization";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { CONFIG_API_V3_SUNSET } from "@/lib/config/config-values";
import { isEmailConfigured } from "@/lib/email/email";
import { isV3SunsetStageId, V3_SUNSET_STAGES } from "@/lib/email/campaigns";
import {
  countV3SunsetAudiences,
  deliverV3SunsetNotice,
  lastV3SunsetSends,
  selectV3SunsetAudience,
  v3SunsetSendDetails,
  withV3SunsetSendLock,
} from "@/lib/admin/v3-sunset-notice";
import { logError } from "@/lib/logging/log";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const PAGE_SIZE = 50;
// A stage is one message on the calendar. Sending it twice in a week is a
// double click or two admins at once, not a plan.
const RESEND_COOLDOWN_DAYS = 7;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Admin only, like the broadcast composer: it lists every key owner's email
 *  and mails them. */
async function gate() {
  return requirePermission(STAFF_PERMISSIONS.TRIGGER_MAINTENANCE);
}

function forbidden() {
  return NextResponse.json(
    { error: "Admin access required." },
    { status: 403 },
  );
}

/** The configured sunset as a date, or null while the release has not set it. */
function sunsetDate(): string | null {
  if (!CONFIG_API_V3_SUNSET) return null;
  return Number.isNaN(Date.parse(CONFIG_API_V3_SUNSET))
    ? null
    : CONFIG_API_V3_SUNSET;
}

/**
 * GET /api/internal/admin/api-key-versions?only=v3|no-client&page=N
 *
 * Live API keys by the API version and client of their last authenticated
 * call (listApiKeysByVersionUsage: v3 first, then keys not seen since the
 * telemetry columns existed, then v4; a NULL client first within each), with
 * the owner and the last-used time. `only` narrows to the two lists the review
 * a month before the sunset reads. Also returns the sunset notice's stages
 * with their audience sizes and when each last went out.
 */
export const GET = withErrorHandling(async (request: Request) => {
  const admin = await gate();
  if (!admin) return forbidden();

  const { searchParams } = new URL(request.url);
  const onlyParam = searchParams.get("only");
  const only =
    onlyParam === "v3" || onlyParam === "no-client" ? onlyParam : undefined;
  const { page, limit, offset } = parsePagination(searchParams, {
    defaultLimit: PAGE_SIZE,
    maxLimit: PAGE_SIZE,
  });

  try {
    const [rows, audiences, lastSent] = await Promise.all([
      // One extra row says whether there is another page without a COUNT(*).
      listApiKeysByVersionUsage({ only, limit: limit + 1, offset }),
      countV3SunsetAudiences(),
      lastV3SunsetSends(),
    ]);
    return NextResponse.json({
      keys: rows.slice(0, limit),
      page,
      hasMore: rows.length > limit,
      sunset: sunsetDate(),
      emailConfigured: isEmailConfigured(),
      stages: V3_SUNSET_STAGES.map((stage) => ({
        ...stage,
        owners: audiences[stage.audience],
        lastSentAt: lastSent[stage.id] ?? null,
      })),
    });
  } catch (error) {
    logError("admin-api-key-versions", "could not list key versions", error);
    return NextResponse.json(
      { error: "Failed to load API key versions." },
      { status: 500 },
    );
  }
});

/**
 * POST /api/internal/admin/api-key-versions   { stage }
 *
 * Sends one stage of the API v3 sunset notice: release day to the owners of
 * keys used in the last 90 days, the reminders to the owners of keys whose
 * last call went to v3. Only ever on an admin's click (the panel confirms
 * first); nothing schedules it. Refused while the sunset date is unset, since
 * the notice names it, and for a stage sent in the last week. Delivery runs
 * after the response, the way a broadcast does.
 */
export const POST = withErrorHandling(async (request: Request) => {
  const admin = await gate();
  if (!admin) return forbidden();

  const body = await readJsonObject(request);
  if (!body.ok) return body.response;
  const stage = body.data.stage;
  if (!isV3SunsetStageId(stage)) {
    return NextResponse.json(
      { error: "Unknown notice stage." },
      { status: 400 },
    );
  }

  const sunset = sunsetDate();
  if (!sunset) {
    return NextResponse.json(
      {
        error:
          "The v3 sunset date is not set yet. The release sets it, and the notice names it.",
      },
      { status: 409 },
    );
  }
  if (!isEmailConfigured()) {
    return NextResponse.json(
      { error: "This deployment has no mail server configured." },
      { status: 409 },
    );
  }

  const sent = await withV3SunsetSendLock(stage, async () => {
    const lastSentAt = (await lastV3SunsetSends())[stage];
    if (
      lastSentAt &&
      Date.now() - Date.parse(lastSentAt) < RESEND_COOLDOWN_DAYS * DAY_MS
    ) {
      return NextResponse.json(
        {
          error: `This notice already went out in the last ${RESEND_COOLDOWN_DAYS} days.`,
        },
        { status: 409 },
      );
    }

    const audience = V3_SUNSET_STAGES.find((s) => s.id === stage)!.audience;
    const recipients = await selectV3SunsetAudience(audience);
    if (recipients.length === 0) {
      return NextResponse.json(
        { error: "No key owner is in this notice's audience." },
        { status: 422 },
      );
    }

    await logAction(
      admin.id,
      null,
      "api_v3_sunset_notice_sent",
      v3SunsetSendDetails(stage, recipients.length),
      await getClientIp(),
    );

    void deliverV3SunsetNotice(stage, sunset, recipients);

    return NextResponse.json({ queued: recipients.length });
  });
  return (
    sent ??
    NextResponse.json(
      { error: "This notice is already being sent by another admin." },
      { status: 409 },
    )
  );
});
