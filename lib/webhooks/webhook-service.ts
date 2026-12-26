/**
 * Making, changing and deleting a webhook. The website
 * (app/api/internal/webhooks) and API v4 (/webhooks) both go through here, so
 * a key meets the same plan limits, ownership and target checks its owner does.
 */
import { randomBytes } from "node:crypto";
import pool from "@/lib/database/db";
import { getClientIp } from "@/lib/api/request-utils";
import {
  getAssignableTeamIds,
  getTeamResourceAccess,
} from "@/lib/auth/team-resource-access";
import {
  getUserPlanLimits,
  planFeatureMessage,
  planLimitMessage,
  userHasPlanFeature,
  withinPlanLimit,
} from "@/lib/billing/plan-limits";
import { getSetting } from "@/lib/config/runtime-config";
import {
  webhookCreatedEmail,
  webhookDeletedEmail,
  webhookModifiedEmail,
} from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { validateScanTarget } from "@/lib/scanner/safe-fetch";
import { parseRowId } from "@/lib/teams/parse-id";
import {
  deliveryFormat,
  detectWebhookType,
  isWebhookType,
  resolveWebhookType,
  WEBHOOK_NAME_MAX,
  WEBHOOK_TYPE_ERROR,
  type WebhookType,
} from "@/lib/webhooks/detect-type";
import {
  defaultWebhookEvents,
  isSeverityName,
  parseWebhookEvents,
  WEBHOOK_EVENTS_ERROR,
  WEBHOOK_MIN_SEVERITY_ERROR,
} from "@/lib/webhooks/events";
import {
  encryptWebhookSecret,
  readWebhookHost,
  readWebhookUrl,
  storeWebhookUrl,
} from "@/lib/webhooks/secret";

/** Who is asking: a signed-in session or an API key's owner. */
export interface WebhookActor {
  userId: number;
  email: string;
}

export interface WebhookFailure {
  ok: false;
  status: number;
  error: string;
}

const refuse = (status: number, error: string): WebhookFailure => ({
  ok: false,
  status,
  error,
});

export interface WebhookRow {
  id: number;
  name: string;
  type: string;
  active: boolean;
  user_id: number;
  team_id: number | null;
  created_at: Date | string;
  events: string[];
  min_severity: string | null;
  consecutive_failures: number;
  last_failure_at: Date | string | null;
  paused_by_system: boolean;
  url_host: string | null;
}

export interface WebhookDelivery {
  id: number;
  event_type: string;
  http_status: number | null;
  response_snippet: string | null;
  attempted_at: Date | string;
}

/** The caller's own webhooks and the ones their teams share, newest first.
 *  The stored address comes along closed: see readWebhookUrl. */
export async function listWebhookRows(userId: number) {
  const result = await pool.query<
    WebhookRow & { url: string | null; url_encrypted: string | null }
  >(
    `SELECT id, url, url_encrypted, url_host, name, type, active, user_id, team_id, created_at,
            events, min_severity, consecutive_failures, last_failure_at, paused_by_system
       FROM webhooks
     WHERE user_id = $1
        OR team_id IN (SELECT team_id FROM team_members WHERE user_id = $1)
     ORDER BY created_at DESC`,
    [userId],
  );
  return result.rows;
}

export async function createWebhook(
  actor: WebhookActor,
  body: Record<string, unknown>,
  request: Request,
): Promise<
  | { ok: true; row: WebhookRow & { url: string; secret: string } }
  | WebhookFailure
> {
  if (!(await getSetting("FEATURE_WEBHOOKS"))) {
    return refuse(403, "Webhooks are disabled on this deployment.");
  }

  const {
    url,
    name,
    type: userType,
    events: userEvents,
    min_severity: userMinSeverity,
  } = body;
  if (!url || typeof url !== "string") {
    return refuse(400, "Webhook URL is required");
  }
  // An omitted name is "Default"; a name that is there must be text. A number
  // used to pass the check below, create the webhook, and then fail in the
  // confirmation email, after the secret had been generated and could never be
  // shown.
  if (name !== undefined && name !== null && typeof name !== "string") {
    return refuse(400, "Invalid name");
  }
  let events: string[] | null = null;
  if (userEvents !== undefined) {
    events = parseWebhookEvents(userEvents);
    if (events === null) {
      return refuse(400, WEBHOOK_EVENTS_ERROR);
    }
  }
  if (
    userMinSeverity !== undefined &&
    userMinSeverity !== null &&
    !isSeverityName(userMinSeverity)
  ) {
    return refuse(400, WEBHOOK_MIN_SEVERITY_ERROR);
  }

  // Detected from the URL unless the caller pinned one of the real types
  // (WEBHOOK_TYPES). Anything else is refused rather than stored: see
  // resolveWebhookType for what silently accepting it used to cost.
  const webhookType = resolveWebhookType(userType, url);
  if (webhookType === null) {
    return refuse(400, WEBHOOK_TYPE_ERROR);
  }
  if (
    webhookType !== "generic" &&
    !(await userHasPlanFeature(actor.userId, "chat_alerts"))
  ) {
    return refuse(
      403,
      planFeatureMessage(
        "Slack, Discord and Microsoft Teams alerts",
        "chat_alerts",
      ),
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    return refuse(400, "Invalid URL");
  }

  // ssrf: defer to the canonical private-IP / private-hostname guard
  // in lib/scanner/safe-fetch.ts. The previous hand-rolled blocklist
  // missed 127.0.0.2, 169.254.0.1, IPv6 ULA, IPv4-mapped IPv6, NAT64,
  // and any future CIDR the canonical guard adds.
  if (parsedUrl.protocol !== "https:") {
    return refuse(400, "Webhook URL must be a public HTTPS endpoint.");
  }
  const scanSafety = await validateScanTarget(parsedUrl.href);
  if (!scanSafety.safe) {
    return refuse(
      400,
      scanSafety.reason || "Webhook URL blocked for security reasons.",
    );
  }

  const countRes = await pool.query(
    "SELECT COUNT(*)::int as count FROM webhooks WHERE user_id = $1",
    [actor.userId],
  );
  const planLimits = await getUserPlanLimits(actor.userId);
  if (
    planLimits &&
    !withinPlanLimit(countRes.rows[0].count, planLimits.webhooks)
  ) {
    return refuse(400, planLimitMessage("Webhooks", planLimits.webhooks));
  }

  // Capped to the column (VARCHAR(100)) as PATCH does, so a long name is
  // shortened instead of failing the INSERT.
  const webhookName =
    (typeof name === "string" ? name.trim() : "").slice(0, WEBHOOK_NAME_MAX) ||
    "Default";
  const webhookEvents =
    events ?? defaultWebhookEvents(deliveryFormat(webhookType, url));

  // Generated here (not left to the column's migration-backfill DEFAULT)
  // so every webhook created through this route gets a fresh secret from
  // Node's own CSPRNG, the same primitive api-keys.ts uses for API keys.
  // Returned once in the response below and never selected by GET --
  // same "shown once" contract as an API key's raw_key.
  const secret = randomBytes(32).toString("hex");

  // The column stores ciphertext (AUDIT-009#webhook-01), so the plaintext is
  // attached to the response here instead of coming back through RETURNING:
  // a RETURNING secret would hand the caller the ciphertext.
  //
  // The plan cap is re-checked INSIDE the INSERT, not only by the count
  // above. Count-then-insert is check-then-act: two requests that both read
  // the same count before either writes both pass the gate, and the account
  // ends up over its plan's webhook cap with no way for anything to notice
  // afterwards. The guarded form is the one schedules/route.ts and
  // lib/rate-limiting/daily-limits.ts already use. A null cap means unlimited
  // (billing off, or the plan's own -1) and the WHERE then always holds.
  //
  // The URL is a credential too (enc-2): a Discord or Slack webhook's path is
  // what lets anyone post into that channel. It goes to url_encrypted with url
  // left '', and the response carries the URL the caller sent for the same
  // reason the secret is attached rather than returned.
  const webhookCap =
    planLimits && planLimits.webhooks !== -1 ? planLimits.webhooks : null;
  const storedUrl = storeWebhookUrl(url);
  const result = await pool.query(
    `INSERT INTO webhooks (user_id, url, name, type, secret, url_encrypted, url_host, events, min_severity)
     SELECT $1, $2, $3, $4, $5, $7, $8, $9::text[], $10::varchar
     WHERE $6::int IS NULL
        OR (SELECT COUNT(*) FROM webhooks WHERE user_id = $1) < $6::int
     RETURNING id, name, type, active, user_id, team_id, created_at, events, min_severity,
               consecutive_failures, last_failure_at, paused_by_system`,
    [
      actor.userId,
      storedUrl.url,
      webhookName,
      webhookType,
      encryptWebhookSecret(secret),
      webhookCap,
      storedUrl.urlEncrypted,
      storedUrl.urlHost,
      webhookEvents,
      userMinSeverity ?? null,
    ],
  );
  if (result.rows.length === 0) {
    // The guard refused: another request took the last slot between the
    // count above and this statement. Answered exactly as the count would
    // have answered it.
    return refuse(400, planLimitMessage("Webhooks", planLimits?.webhooks ?? 0));
  }

  // Send notification email
  // audit-log: getClientIp respects
  // TRUSTED_PROXY_CIDR so a forged X-Forwarded-For can't poison
  // the audit-log IP.
  const ip = (await getClientIp()) || "Unknown";
  const userAgent = request.headers.get("user-agent") || "Unknown";
  const emailContent = await webhookCreatedEmail(
    await resolveRecipientLocale({ userId: actor.userId }),
    webhookName,
    url,
    webhookType,
    {
      ipAddress: ip,
      userAgent,
    },
  );

  sendNotificationEmail({
    userId: actor.userId,
    userEmail: actor.email,
    type: "webhooks",
    emailContent,
  }).catch((err) =>
    console.error("Failed to send webhook created notification:", err),
  );

  return {
    ok: true,
    row: { ...result.rows[0], url, url_host: storedUrl.urlHost, secret },
  };
}

/**
 * Ownership is not a single UPDATE ... WHERE id = $n AND user_id = $n: a
 * webhook can be team-assigned, so write access is decided by
 * getTeamResourceAccess against a SELECT'd user_id/team_id first. A caller
 * with no read access at all (not the owner, not a co-member of an assigned
 * team) gets 404. A read-only co-member gets 403, since they legitimately know
 * it exists.
 */
export async function updateWebhook(
  actor: WebhookActor,
  id: number,
  body: Record<string, unknown>,
  request: Request,
): Promise<
  { ok: true; row: WebhookRow & { url: string | null } } | WebhookFailure
> {
  const {
    active,
    url,
    name,
    type: userType,
    teamId,
    events: userEvents,
    min_severity: userMinSeverity,
  } = body;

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
    return refuse(400, "Nothing to update");
  }
  if (
    hasTeamId &&
    teamId !== null &&
    (typeof teamId !== "number" || parseRowId(teamId) === null)
  ) {
    return refuse(400, "teamId must be a number or null");
  }
  if (hasActive && typeof active !== "boolean") {
    return refuse(400, "active must be a boolean");
  }
  if (hasName && (typeof name !== "string" || !name.trim())) {
    return refuse(400, "Invalid name");
  }
  const events = hasEvents ? parseWebhookEvents(userEvents) : null;
  if (hasEvents && events === null) {
    return refuse(400, WEBHOOK_EVENTS_ERROR);
  }
  if (
    hasMinSeverity &&
    userMinSeverity !== null &&
    !isSeverityName(userMinSeverity)
  ) {
    return refuse(400, WEBHOOK_MIN_SEVERITY_ERROR);
  }
  // An allowlist, not just a typeof. Any non-"auto" string used to be written
  // to the column unchanged, and nothing downstream validates it either:
  // scan-notifications.ts branches on "discord" and "slack" and treats
  // everything else as generic, so a Discord webhook edited to "Discord"
  // silently started receiving flat JSON instead of an embed. "auto" is
  // accepted here and never stored -- it means re-detect from the URL.
  if (hasType && userType !== "auto" && !isWebhookType(userType)) {
    return refuse(400, WEBHOOK_TYPE_ERROR);
  }

  // GET hands a read-only teammate `url: null`. Echoing that row back must not
  // read as "clear the address", so it is named rather than left to the
  // generic parse failure below.
  if (url === null) {
    return refuse(
      400,
      "url cannot be null. Send the full https:// address, or leave url out to keep the current one.",
    );
  }

  // The shape of the URL is checked here and its destination further down,
  // after the caller's access: the destination check resolves DNS, and that
  // is not work to do for someone about to get a 403.
  let parsedUrl: URL | undefined;
  if (hasUrl) {
    if (typeof url !== "string") {
      return refuse(400, "Invalid URL");
    }
    try {
      parsedUrl = new URL(url);
    } catch {
      return refuse(400, "Invalid URL");
    }
    // ssrf: same rules as creation (app/api/v3/webhooks/route.ts) --
    // HTTPS-only, then the canonical private-IP / private-hostname guard.
    if (parsedUrl.protocol !== "https:") {
      return refuse(400, "Webhook URL must be a public HTTPS endpoint.");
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
    return refuse(404, "Webhook not found");
  }
  const access = await getTeamResourceAccess(
    actor.userId,
    webhook.user_id,
    webhook.team_id,
  );
  if (!access.canRead) {
    return refuse(404, "Webhook not found");
  }
  if (!access.canWrite) {
    return refuse(403, "You don't have permission to edit this webhook.");
  }

  // Team write access covers pausing and renaming. It does not cover the
  // destination: every delivery is signed with the creator's secret, so a
  // teammate who could change the URL could send the team's scan results,
  // under the creator's signature, anywhere they liked. Changing the type
  // decides what shape those results leave in, so it goes with the URL.
  if ((hasUrl || hasType) && webhook.user_id !== actor.userId) {
    return refuse(403, "Only this webhook's owner can change its URL or type.");
  }

  let validatedUrl: string | undefined;
  let resolvedType: WebhookType | undefined;
  if (parsedUrl) {
    const scanSafety = await validateScanTarget(parsedUrl.href);
    if (!scanSafety.safe) {
      return refuse(
        400,
        scanSafety.reason || "Webhook URL blocked for security reasons.",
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
    return refuse(
      403,
      planFeatureMessage(
        "Slack, Discord and Microsoft Teams alerts",
        "chat_alerts",
      ),
    );
  }

  let teamIdUpdate: number | null | undefined;
  if (hasTeamId) {
    // Only the webhook's own creator may change which team it's assigned
    // to -- a team member with write access can edit/pause it, but
    // re-homing it to a different team is an ownership-level decision.
    if (webhook.user_id !== actor.userId) {
      return refuse(403, "Only this webhook's owner can change its team.");
    }
    if (teamId === null) {
      teamIdUpdate = null;
    } else {
      const assignable = await getAssignableTeamIds(actor.userId);
      if (!assignable.includes(teamId as number)) {
        return refuse(400, "You cannot assign this webhook to that team.");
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
    return refuse(400, "Nothing to update");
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
    return refuse(404, "Webhook not found");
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
  if (validatedUrl !== undefined && validatedUrl !== readWebhookUrl(webhook)) {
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
      actor,
      webhook,
      name: updated.name,
      changes,
      endpoint: openedUrl ?? "",
    });
  }

  return {
    ok: true,
    row: {
      ...updated,
      url: openedUrl,
      url_host: readWebhookHost(result.rows[0]),
    },
  };
}

/**
 * The alert goes to the webhook's creator, who owns where its results go,
 * even when a teammate with write access made the change. Best effort: a mail
 * failure is logged and never fails the edit.
 */
async function notifyWebhookModified(input: {
  request: Request;
  actor: WebhookActor;
  webhook: { user_id: number };
  name: string;
  changes: string[];
  endpoint: string;
}): Promise<void> {
  try {
    const { actor, webhook } = input;
    const byTeammate = webhook.user_id !== actor.userId;
    let ownerEmail = actor.email;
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

export async function deleteWebhook(
  actor: WebhookActor,
  id: number,
  request: Request,
): Promise<{ ok: true } | WebhookFailure> {
  // Get webhook details before deleting for the email
  const webhookResult = await pool.query(
    "SELECT name, user_id, team_id FROM webhooks WHERE id = $1",
    [id],
  );
  const webhook = webhookResult.rows[0];

  // An id that matches nothing is a 404, like every sibling route. It used to
  // fall through to a DELETE that removed no rows and then answer 200, which
  // inverted the very thing the line below is for: a webhook that EXISTS and
  // is not yours already answers 404 rather than 403 so that a caller cannot
  // tell one from the other, and answering 200 for "no such id" handed back
  // exactly that distinction.
  if (!webhook) {
    return refuse(404, "Webhook not found.");
  }

  const access = await getTeamResourceAccess(
    actor.userId,
    webhook.user_id,
    webhook.team_id,
  );
  if (!access.canRead) {
    return refuse(404, "Webhook not found.");
  }
  if (!access.canWrite) {
    return refuse(403, "You don't have permission to delete this webhook.");
  }

  await pool.query("DELETE FROM webhooks WHERE id = $1", [id]);

  // The row existed: anything else returned 404 above.
  {
    // audit-log: trusted client IP only.
    const ip = (await getClientIp()) || "Unknown";
    const userAgent = request.headers.get("user-agent") || "Unknown";
    const emailContent = await webhookDeletedEmail(
      await resolveRecipientLocale({ userId: actor.userId }),
      webhookResult.rows[0].name,
      {
        ipAddress: ip,
        userAgent,
      },
    );

    sendNotificationEmail({
      userId: actor.userId,
      userEmail: actor.email,
      type: "webhooks",
      emailContent,
    }).catch((err) =>
      console.error("Failed to send webhook deleted notification:", err),
    );
  }

  return { ok: true };
}

const MAX_DELIVERIES = 50;

/**
 * The attempt log for one webhook.
 *
 * lib/webhooks/delivery.ts has written a row per attempt since it shipped,
 * and its index on (webhook_id, attempted_at DESC) was shaped for exactly
 * this read, but nothing ever SELECTed the table: a user whose webhook was
 * failing had no way to see why, despite the answer being recorded
 * (AUDIT-011#drift-25).
 *
 * Read access follows the same rule as the webhook list: the owner, or any
 * co-member of the team the webhook is assigned to. http_status is null on
 * a network error or an SSRF block, in which case response_snippet carries
 * the error text; neither ever contains the request payload. response_snippet
 * is withheld from anyone who cannot edit the webhook.
 */
export async function listWebhookDeliveries(
  userId: number,
  id: number,
): Promise<{ ok: true; deliveries: WebhookDelivery[] } | WebhookFailure> {
  const existing = await pool.query<{
    user_id: number;
    team_id: number | null;
  }>("SELECT user_id, team_id FROM webhooks WHERE id = $1", [id]);
  const webhook = existing.rows[0];
  if (!webhook) {
    return refuse(404, "Webhook not found");
  }

  const access = await getTeamResourceAccess(
    userId,
    webhook.user_id,
    webhook.team_id,
  );
  if (!access.canRead) {
    return refuse(404, "Webhook not found");
  }

  const result = await pool.query<WebhookDelivery>(
    `SELECT id, event_type, http_status, response_snippet, attempted_at
       FROM webhook_deliveries
      WHERE webhook_id = $1
      ORDER BY attempted_at DESC, id DESC
      LIMIT $2`,
    [id, MAX_DELIVERIES],
  );

  // A teammate who cannot edit the webhook gets its host and not its URL, and
  // a receiver's error page can echo the path it was called on ("Cannot POST
  // /hook-secret"), which on a generic receiver may be the whole credential.
  const deliveries = access.canWrite
    ? result.rows
    : result.rows.map((row) => ({ ...row, response_snippet: null }));

  return { ok: true, deliveries };
}
