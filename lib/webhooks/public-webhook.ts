import { readWebhookHost } from "@/lib/webhooks/secret";
import type { WebhookDelivery, WebhookRow } from "./webhook-service";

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

export function publicDelivery(row: WebhookDelivery) {
  return {
    id: row.id,
    event: row.event_type,
    httpStatus: row.http_status,
    responseSnippet: row.response_snippet,
    attemptedAt: iso(row.attempted_at),
  };
}

/** A v4 body with the one key the website spells differently. */
export function webhookBody({
  minSeverity,
  min_severity: _snake,
  ...body
}: Record<string, unknown>): Record<string, unknown> {
  return minSeverity === undefined
    ? body
    : { ...body, min_severity: minSeverity };
}
