import { NextRequest, NextResponse } from "next/server";
import {
  planFeatureMessage,
  userHasPlanFeature,
} from "@/lib/billing/plan-limits";
import { readJsonObject, withErrorHandling } from "@/lib/api/api-utils";
import { parseRowId } from "@/lib/teams/parse-id";
import { parseIdParam } from "@/lib/api/path-id";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { validateScanTarget } from "@/lib/scanner/safe-fetch";
import { getClientIp } from "@/lib/api/request-utils";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { webhookModifiedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import {
  detectWebhookType,
  isWebhookType,
  WEBHOOK_NAME_MAX,
  WEBHOOK_TYPE_ERROR,
  type WebhookType,
} from "@/lib/webhooks/detect-type";
import {
  isSeverityName,
  parseWebhookEvents,
  WEBHOOK_EVENTS_ERROR,
  WEBHOOK_MIN_SEVERITY_ERROR,
} from "@/lib/webhooks/events";
import {
  readWebhookHost,
  readWebhookUrl,
  storeWebhookUrl,
} from "@/lib/webhooks/secret";
import {
  getTeamResourceAccess,
  getAssignableTeamIds,
} from "@/lib/auth/team-resource-access";

/**
 * PATCH /api/v3/webhooks/[id] — edit or pause/resume a webhook.
 *
 * Distinct from the existing PATCH /api/v3/webhooks (body: { id }), which
 * sends a one-off test payload and is left untouched. This is the actual
 * "update the resource" route: at minimum { active: boolean } to pause or
 * resume delivery, plus optionally { url, name, type, teamId } for a full
 * edit.
 *
 * Ownership is no longer a single UPDATE ... WHERE id = $n AND user_id =
 * $n statement -- a webhook can now be team-assigned, so write access is
 * decided by getTeamResourceAccess (see lib/auth/team-resource-access.ts)
 * against a SELECT'd user_id/team_id first. The 404-vs-403 split is
 * preserved deliberately: a caller with no read access at all (not the
 * owner, not a co-member of an assigned team) gets 404, same as before --
 * a read-only (viewer-role) co-member gets 403, since they legitimately
 * know the resource exists.
 */
export const PATCH = withErrorHandling(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const session = await getSession();
    if (!session)
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );

    const { id: idParam } = await params;
    const id = parseIdParam(idParam);
    if (id === null) {
      return NextResponse.json(
        { error: "Invalid webhook id" },
        { status: 400 },
      );
    }

    // An empty body is allowed through so that it is answered as "Nothing to
    // update" below, the same as `{}`.
    const parsed = await readJsonObject(request, { allowEmpty: true });
    if (!parsed.ok) return parsed.response;
    const {
      active,
      url,
      name,
      type: userType,
      teamId,
      events: userEvents,
      min_severity: userMinSeverity,
    } = parsed.data;

    const hasActive = active !== undefined;
    const hasUrl = url !== undefined;
    const hasName = name !== undefined;
    const hasType = userType !== undefined;
    const hasTeamId = teamId !== undefined;
    const hasEvents = userEvents !== undefined;
    const hasMinSeverity = userMinSeverity !== undefined;

    if (
      !hasActive &&
      !hasUrl &&
      !hasName &&
      !hasType &&
      !hasTeamId &&
      !hasEvents &&
      !hasMinSeverity
    ) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }
    if (
      hasTeamId &&
      teamId !== null &&
      (typeof teamId !== "number" || parseRowId(teamId) === null)
    ) {
      return NextResponse.json(
        { error: "teamId must be a number or null" },
        { status: 400 },
      );
    }
    if (hasActive && typeof active !== "boolean") {
      return NextResponse.json(
        { error: "active must be a boolean" },
        { status: 400 },
      );
    }
    if (hasName && (typeof name !== "string" || !name.trim())) {
      return NextResponse.json({ error: "Invalid name" }, { status: 400 });
    }
    const events = hasEvents ? parseWebhookEvents(userEvents) : null;
    if (hasEvents && events === null) {
      return NextResponse.json(
        { error: WEBHOOK_EVENTS_ERROR },
        { status: 400 },
      );
    }
    if (
      hasMinSeverity &&
      userMinSeverity !== null &&
      !isSeverityName(userMinSeverity)
    ) {
      return NextResponse.json(
        { error: WEBHOOK_MIN_SEVERITY_ERROR },
        { status: 400 },
      );
    }
    // An allowlist, not just a typeof. Any non-"auto" string used to be written
    // to the column unchanged, and nothing downstream validates it either:
    // scan-notifications.ts branches on "discord" and "slack" and treats
    // everything else as generic, so a Discord webhook edited to "Discord"
    // silently started receiving flat JSON instead of an embed. "auto" is
    // accepted here and never stored -- it means re-detect from the URL.
    if (hasType && userType !== "auto" && !isWebhookType(userType)) {
      return NextResponse.json({ error: WEBHOOK_TYPE_ERROR }, { status: 400 });
    }

    // GET hands a read-only teammate `url: null`. Echoing that row back must not
    // read as "clear the address", so it is named rather than left to the
    // generic parse failure below.
    if (url === null) {
      return NextResponse.json(
        {
          error:
            "url cannot be null. Send the full https:// address, or leave url out to keep the current one.",
        },
        { status: 400 },
      );
    }

    // The shape of the URL is checked here and its destination further down,
    // after the caller's access: the destination check resolves DNS, and that
    // is not work to do for someone about to get a 403.
    let parsedUrl: URL | undefined;
    if (hasUrl) {
      if (typeof url !== "string") {
        return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
      }
      try {
        parsedUrl = new URL(url);
      } catch {
        return NextResponse.json({ error: "Invalid URL" }, { status: 400 });
      }
      // ssrf: same rules as creation (app/api/v3/webhooks/route.ts) --
      // HTTPS-only, then the canonical private-IP / private-hostname guard.
      if (parsedUrl.protocol !== "https:") {
        return NextResponse.json(
          { error: "Webhook URL must be a public HTTPS endpoint." },
          { status: 400 },
        );
      }
    }

    // The columns beyond the owner and team are what the modification alert
    // compares against, so it names only what really changed.
    const existingRes = await pool.query<{
      user_id: number;
      team_id: number | null;
      name?: string;
      type?: string;
      active?: boolean;
      url?: string | null;
      url_encrypted?: string | null;
    }>(
      "SELECT user_id, team_id, name, type, active, url, url_encrypted FROM webhooks WHERE id = $1",
      [id],
    );
    const webhook = existingRes.rows[0];
    if (!webhook) {
      return NextResponse.json({ error: "Webhook not found" }, { status: 404 });
    }
    const access = await getTeamResourceAccess(
      session.userId,
      webhook.user_id,
      webhook.team_id,
    );
    if (!access.canRead) {
      return NextResponse.json({ error: "Webhook not found" }, { status: 404 });
    }
    if (!access.canWrite) {
      return NextResponse.json(
        { error: "You don't have permission to edit this webhook." },
        { status: 403 },
      );
    }

    // Team write access covers pausing and renaming. It does not cover the
    // destination: every delivery is signed with the creator's secret, so a
    // teammate who could change the URL could send the team's scan results,
    // under the creator's signature, anywhere they liked. Changing the type
    // decides what shape those results leave in, so it goes with the URL.
    if ((hasUrl || hasType) && webhook.user_id !== session.userId) {
      return NextResponse.json(
        { error: "Only this webhook's owner can change its URL or type." },
        { status: 403 },
      );
    }

    let validatedUrl: string | undefined;
    let resolvedType: WebhookType | undefined;
    if (parsedUrl) {
      const scanSafety = await validateScanTarget(parsedUrl.href);
      if (!scanSafety.safe) {
        return NextResponse.json(
          {
            error:
              scanSafety.reason || "Webhook URL blocked for security reasons.",
          },
          { status: 400 },
        );
      }
      validatedUrl = parsedUrl.href;
      // Re-detect type when the URL changes, same as creation, unless the
      // caller explicitly pinned a non-"auto" type in the same request.
      resolvedType =
        hasType && isWebhookType(userType)
          ? userType
          : detectWebhookType(url as string);
    } else if (hasType && isWebhookType(userType)) {
      resolvedType = userType;
    }
    if (
      resolvedType &&
      resolvedType !== "generic" &&
      !(await userHasPlanFeature(webhook.user_id, "chat_alerts"))
    ) {
      return NextResponse.json(
        {
          error: planFeatureMessage(
            "Slack, Discord and Microsoft Teams alerts",
            "chat_alerts",
          ),
        },
        { status: 403 },
      );
    }

    let teamIdUpdate: number | null | undefined;
    if (hasTeamId) {
      // Only the webhook's own creator may change which team it's assigned
      // to -- a team member with write access can edit/pause it, but
      // re-homing it to a different team is an ownership-level decision.
      if (webhook.user_id !== session.userId) {
        return NextResponse.json(
          { error: "Only this webhook's owner can change its team." },
          { status: 403 },
        );
      }
      if (teamId === null) {
        teamIdUpdate = null;
      } else {
        const assignable = await getAssignableTeamIds(session.userId);
        if (!assignable.includes(teamId as number)) {
          return NextResponse.json(
            { error: "You cannot assign this webhook to that team." },
            { status: 400 },
          );
        }
        teamIdUpdate = teamId as number;
      }
    }

    const setClauses: string[] = [];
    const values: unknown[] = [];
    if (hasActive) {
      setClauses.push(`active = $${values.length + 1}`);
      values.push(active);
      // Pausing or resuming by hand starts the failure streak over and takes
      // the system's mark off, so a webhook the owner switched back on gets
      // the full threshold again instead of pausing on its next failure.
      setClauses.push("consecutive_failures = 0", "paused_by_system = false");
    }
    if (validatedUrl !== undefined) {
      // Encrypted like the address POST stores (enc-2). url_encrypted is set
      // even when it is null, so a ciphertext of the old address is never
      // left to win over the new one.
      const stored = storeWebhookUrl(validatedUrl);
      setClauses.push(`url = $${values.length + 1}`);
      values.push(stored.url);
      setClauses.push(`url_encrypted = $${values.length + 1}`);
      values.push(stored.urlEncrypted);
      setClauses.push(`url_host = $${values.length + 1}`);
      values.push(stored.urlHost);
      // A new endpoint is a new streak.
      if (!hasActive) setClauses.push("consecutive_failures = 0");
    }
    if (hasName) {
      setClauses.push(`name = $${values.length + 1}`);
      values.push((name as string).trim().slice(0, WEBHOOK_NAME_MAX));
    }
    if (resolvedType !== undefined) {
      setClauses.push(`type = $${values.length + 1}`);
      values.push(resolvedType);
    }
    if (hasTeamId) {
      setClauses.push(`team_id = $${values.length + 1}`);
      values.push(teamIdUpdate);
    }
    if (events !== null) {
      setClauses.push(`events = $${values.length + 1}::text[]`);
      values.push(events);
    }
    if (hasMinSeverity) {
      setClauses.push(`min_severity = $${values.length + 1}::varchar`);
      values.push(userMinSeverity);
    }

    if (setClauses.length === 0) {
      return NextResponse.json({ error: "Nothing to update" }, { status: 400 });
    }

    values.push(id);

    // Access was already verified above via getTeamResourceAccess, so this
    // UPDATE only needs to match on id -- unlike the old owner-only version,
    // a team member with write access legitimately isn't the row's user_id.
    const result = await pool.query(
      `UPDATE webhooks SET ${setClauses.join(", ")}
     WHERE id = $${values.length}
     RETURNING id, url, url_encrypted, url_host, name, type, active, user_id, team_id, created_at,
               events, min_severity, consecutive_failures, last_failure_at, paused_by_system`,
      values,
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: "Webhook not found" }, { status: 404 });
    }

    // Everyone who reaches this line can write to the webhook, and GET shows
    // a writer the address, so the answer opens it rather than echoing the
    // emptied url column.
    const { url_encrypted: _ciphertext, ...updated } = result.rows[0];
    const openedUrl = readWebhookUrl(result.rows[0]);

    // Where the results go, what shape they leave in, whether they leave at
    // all and who else sees them are the four changes that matter to the
    // creator. A rename and a filter change are not worth an email.
    const changes: string[] = [];
    if (
      validatedUrl !== undefined &&
      validatedUrl !== readWebhookUrl(webhook)
    ) {
      changes.push("address");
    }
    if (resolvedType !== undefined && resolvedType !== webhook.type) {
      changes.push("type");
    }
    if (hasActive && active !== webhook.active) {
      changes.push(active ? "resumed" : "paused");
    }
    if (hasTeamId && teamIdUpdate !== webhook.team_id) changes.push("team");
    if (changes.length > 0) {
      void notifyWebhookModified({
        request,
        session,
        webhook,
        name: updated.name,
        changes,
        endpoint: openedUrl ?? "",
      });
    }

    return NextResponse.json({
      ...updated,
      url: openedUrl,
      url_host: readWebhookHost(result.rows[0]),
    });
  },
);

/**
 * The alert goes to the webhook's creator, who owns where its results go,
 * even when a teammate with write access made the change. Best effort: a mail
 * failure is logged and never fails the edit.
 */
async function notifyWebhookModified(input: {
  request: NextRequest;
  session: { userId: number; email: string };
  webhook: { user_id: number };
  name: string;
  changes: string[];
  endpoint: string;
}): Promise<void> {
  try {
    const { session, webhook } = input;
    const byTeammate = webhook.user_id !== session.userId;
    let ownerEmail = session.email;
    if (byTeammate) {
      const owner = await pool.query<{ email: string }>(
        "SELECT email FROM users WHERE id = $1",
        [webhook.user_id],
      );
      if (owner.rows.length === 0) return;
      ownerEmail = owner.rows[0].email;
    }
    await sendNotificationEmail({
      userId: webhook.user_id,
      userEmail: ownerEmail,
      type: "webhooks",
      emailContent: await webhookModifiedEmail(
        await resolveRecipientLocale({ userId: webhook.user_id }),
        input.name,
        input.changes,
        input.endpoint,
        {
          ipAddress: (await getClientIp()) || "Unknown",
          userAgent: input.request.headers.get("user-agent") || "Unknown",
          byTeammate,
        },
      ),
    });
  } catch (err) {
    console.error("Failed to send webhook modified notification:", err);
  }
}
