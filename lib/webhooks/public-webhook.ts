import { readWebhookHost } from "@/lib/webhooks/secret";
import {
  isSeverityName,
  WEBHOOK_MIN_SEVERITY_ERROR,
} from "@/lib/webhooks/events";
import type {
  WebhookDelivery,
  WebhookFailure,
  WebhookRow,
} from "./webhook-service";

const iso = (value: Date | string | null) =>
  value === null ? null : new Date(value).toISOString();

/**
 * A webhook as API v4 answers it: named keys only. The address stays out, even
 * for its owner: on Discord and Slack it is the credential for posting there,
 * and a key that may only read should not be able to hand it on.
 */
export function publicWebhook(row: WebhookRow, callerId: number) {
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    urlHost: readWebhookHost(row),
    active: row.active,
    events: row.events,
    minSeverity: row.min_severity,
    owned: row.user_id === callerId,
    consecutiveFailures: row.consecutive_failures,
    lastFailureAt: iso(row.last_failure_at),
    pausedBySystem: row.paused_by_system,
    createdAt: iso(row.created_at),
  };
}

/** Without the answer's text: an error page often repeats the address it was
 *  asked for, and the address stays out of v4. */
export function publicDelivery(row: WebhookDelivery) {
  return {
    id: row.id,
    event: row.event_type,
    httpStatus: row.http_status,
    attemptedAt: iso(row.attempted_at),
  };
}

/**
 * A v4 body in the website's spelling, or why it is refused. The team is
 * refused because who else can see and change a webhook is decided on the
 * website, and the website's spelling because ignoring it would make a webhook
 * without the filter its caller asked for.
 */
export function webhookBody({
  minSeverity,
  ...body
}: Record<string, unknown>):
  { ok: true; body: Record<string, unknown> } | WebhookFailure {
  const refuse = (error: string): WebhookFailure => ({
    ok: false,
    status: 400,
    error,
  });
  if ("teamId" in body) {
    return refuse("A webhook's team can only be set on the website.");
  }
  if ("min_severity" in body) return refuse("Send minSeverity instead.");
  if (minSeverity === undefined) return { ok: true, body };
  if (minSeverity !== null && !isSeverityName(minSeverity)) {
    return refuse(
      WEBHOOK_MIN_SEVERITY_ERROR.replace("min_severity", "minSeverity"),
    );
  }
  return { ok: true, body: { ...body, min_severity: minSeverity } };
}
