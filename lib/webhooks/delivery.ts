/**
 * Webhook delivery: HMAC signing, one attempt + one retry, and a
 * webhook_deliveries audit row for every attempt.
 *
 * AUDIT-00X follow-up. Previously (lib/scanner/execute-scan.ts) a webhook
 * POST was pure fire-and-forget: no signature (a receiver had no way to
 * prove a payload actually came from VulnRadar), and the response was
 * never inspected, so a receiver returning 500 or timing out was
 * completely invisible. This module fixes both without turning a
 * best-effort notification into a guaranteed-delivery queue -- one retry,
 * a lean per-attempt log row (status + short snippet, never the full
 * body), and an email if both attempts fail.
 */
import { createHmac, randomUUID } from "node:crypto";
import pool from "@/lib/database/db";
import { APP_NAME, APP_URL, ROUTES } from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import { validateScanTarget, safeFetch } from "@/lib/scanner/safe-fetch";
import { safeReadBody } from "@/lib/scanner/read-bounded-body";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { webhookDeliveryFailedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { readWebhookSecret } from "@/lib/webhooks/secret";
import { FAILURE_PAUSE_THRESHOLD } from "@/lib/webhooks/events";

import {
  ATTEMPT_HEADER,
  DELIVERY_HEADER,
  DELIVERY_TIMEOUT_MS,
  EVENT_HEADER,
  RETRY_DELAY_MS,
  SIGNATURE_HEADER,
  SIGNATURE_V2_HEADER,
  TIMESTAMP_HEADER,
} from "@/lib/webhooks/delivery-contract";

export { SIGNATURE_HEADER };

const RESPONSE_SNIPPET_MAX = 500;

// A receiver's error body is whatever it chooses to send, for as long as it
// chooses to send it. Read without a bound, a 500 that streams forever pinned
// the delivery, and on the test route the request that triggered it.
const RESPONSE_READ_MAX_BYTES = 512;
const RESPONSE_READ_TIMEOUT_MS = 3000;

export interface WebhookDeliveryTarget {
  id: number;
  /** The webhook's creator, the one person who can fix it. Not the person
   *  whose scan this is: on a team webhook those differ, and the failure
   *  email used to go to whichever teammate ran the scan. */
  ownerUserId: number;
  /** The scan belongs to someone other than the creator. */
  teammateScan?: boolean;
  /** The opened address (readWebhookUrl in lib/webhooks/secret.ts). null when
   *  the stored ciphertext did not decrypt: nothing is sent and the delivery
   *  log says why. */
  url: string | null;
  type: string;
  /** The stored `webhooks.secret` column value, which is encrypted at rest
   *  since AUDIT-009#webhook-01. Callers pass the column through untouched;
   *  readWebhookSecret() below turns it back into the raw signing secret.
   *  null for a legacy row that predates signing, or a direct-DB insert
   *  that bypassed the app's secret generation. Delivery still happens,
   *  just unsigned, rather than dropping the notification outright. */
  secret: string | null;
}

interface DeliveryAttempt {
  ok: boolean;
  httpStatus: number | null;
  responseSnippet: string;
  /** Refused by our own SSRF check: asking again reads the same answer. */
  blocked?: boolean;
}

/**
 * Whether a second try can plausibly come out differently. A network error,
 * a timeout, a 408, a 429 and a 5xx are the receiver or the path to it having
 * a bad moment. A 400, 401, 403 or 404 is the receiver saying no, and 410 says
 * it is gone: repeating those five seconds later only doubles the load and the
 * log.
 */
function isRetryable(attempt: DeliveryAttempt): boolean {
  if (attempt.blocked) return false;
  const status = attempt.httpStatus;
  return status === null || status === 408 || status === 429 || status >= 500;
}

interface DeliveryIdentity {
  id: string;
  event: string;
  attempt: number;
}

/**
 * HMAC-SHA256 of the exact bytes being sent, hex-encoded. Exported so the
 * signature can be computed and verified independently in tests (and by a
 * receiver implementing their own check) without re-running a delivery.
 */
export function signWebhookPayload(secret: string, body: string): string {
  return createHmac("sha256", secret).update(body, "utf8").digest("hex");
}

/**
 * Every header a delivery carries, for scans and the test button alike. The
 * test used to be its own unsigned POST with no User-Agent, so a receiver that
 * rejects unsigned requests failed the test while real deliveries verified.
 *
 * Built per attempt: the retry signs a fresh timestamp, or a receiver with a
 * freshness window would refuse the delivery it most needs to accept.
 */
export function buildDeliveryHeaders(
  body: string,
  signingSecret: string | null,
  delivery: DeliveryIdentity,
): Record<string, string> {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": `${APP_NAME}-Webhook/1.0`,
    [DELIVERY_HEADER]: delivery.id,
    [EVENT_HEADER]: delivery.event,
    [ATTEMPT_HEADER]: String(delivery.attempt),
    [TIMESTAMP_HEADER]: timestamp,
  };
  if (signingSecret) {
    const timestamped = signWebhookPayload(
      signingSecret,
      `${timestamp}.${body}`,
    );
    headers[SIGNATURE_HEADER] =
      `sha256=${signWebhookPayload(signingSecret, body)}`;
    headers[SIGNATURE_V2_HEADER] = `t=${timestamp},v1=${timestamped}`;
  }
  return headers;
}

/** The start of a receiver's error body, read under a byte and a time bound. */
export async function readResponseSnippet(
  res: Response,
  maxChars: number,
): Promise<string> {
  const text = await safeReadBody(
    res,
    RESPONSE_READ_MAX_BYTES,
    RESPONSE_READ_TIMEOUT_MS,
  );
  return text.slice(0, maxChars);
}

async function attemptDelivery(
  url: string,
  body: string,
  signingSecret: string | null,
  delivery: DeliveryIdentity,
): Promise<DeliveryAttempt> {
  // SSRF guard: re-validate the registered webhook URL through safeFetch
  // before POSTing. The URL was checked at registration (and at edit
  // time), but DNS / routing may have changed since, and safeFetch also
  // blocks redirects to private IPs.
  const safety = await validateScanTarget(url);
  if (!safety.safe) {
    return {
      ok: false,
      httpStatus: null,
      responseSnippet: `Blocked: ${safety.reason || "unsafe URL"}`,
      // A name that no longer resolves is the far end being down, which a
      // retry can outlast; only a real refusal is final.
      blocked: safety.code !== "unreachable",
    };
  }

  try {
    const res = await safeFetch(url, {
      method: "POST",
      headers: buildDeliveryHeaders(body, signingSecret, delivery),
      body,
      signal: AbortSignal.timeout(DELIVERY_TIMEOUT_MS),
    });
    const snippet = res.ok
      ? ""
      : await readResponseSnippet(res, RESPONSE_SNIPPET_MAX);
    return { ok: res.ok, httpStatus: res.status, responseSnippet: snippet };
  } catch (err) {
    return {
      ok: false,
      httpStatus: null,
      responseSnippet: (err instanceof Error ? err.message : String(err)).slice(
        0,
        RESPONSE_SNIPPET_MAX,
      ),
    };
  }
}

async function logDelivery(
  webhookId: number,
  eventType: string,
  attempt: DeliveryAttempt,
): Promise<void> {
  try {
    await pool.query(
      `INSERT INTO webhook_deliveries (webhook_id, event_type, http_status, response_snippet)
       VALUES ($1, $2, $3, $4)`,
      [
        webhookId,
        eventType,
        attempt.httpStatus,
        attempt.responseSnippet || null,
      ],
    );
  } catch (err) {
    console.error(`[${APP_NAME}] Failed to record webhook delivery log`, {
      webhookId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * One more failed event for this webhook, counted in a single statement so two
 * scans failing at once cannot both read the same count. A webhook that has
 * reached the threshold, or whose endpoint said 410 Gone, is switched off in
 * the same statement and marked as paused by the system, which is how the list
 * tells that from the owner's own pause. The SET expressions all see the row as
 * it was, so `active` here is the state before this failure: a webhook the
 * owner paused while the delivery was in flight is not claimed as ours.
 *
 * Returns the streak this failure made, or null when the webhook is gone or
 * the write failed. Exported for the integration test that runs it on Postgres.
 */
export const RECORD_FAILURE_SQL = `UPDATE webhooks
   SET consecutive_failures = consecutive_failures + 1,
       last_failure_at = NOW(),
       active = CASE
         WHEN active AND ($2::boolean OR consecutive_failures + 1 >= $3::int)
         THEN false ELSE active END,
       paused_by_system = paused_by_system
         OR (active AND ($2::boolean OR consecutive_failures + 1 >= $3::int))
 WHERE id = $1
 RETURNING consecutive_failures`;

export async function recordDeliveryFailure(
  webhookId: number,
  gone: boolean,
): Promise<number | null> {
  try {
    const { rows } = await pool.query<{ consecutive_failures: number }>(
      RECORD_FAILURE_SQL,
      [webhookId, gone, FAILURE_PAUSE_THRESHOLD],
    );
    return rows[0]?.consecutive_failures ?? null;
  } catch (err) {
    console.error(`[${APP_NAME}] Failed to record a webhook failure`, {
      webhookId,
      error: err instanceof Error ? err.message : String(err),
    });
    return null;
  }
}

/** A delivery that got through ends the streak. */
export async function recordDeliverySuccess(webhookId: number): Promise<void> {
  try {
    await pool.query(
      `UPDATE webhooks SET consecutive_failures = 0
        WHERE id = $1 AND consecutive_failures <> 0`,
      [webhookId],
    );
  } catch (err) {
    console.error(`[${APP_NAME}] Failed to reset a webhook failure streak`, {
      webhookId,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

async function notifyDeliveryFailed(
  webhook: WebhookDeliveryTarget,
  url: string,
  first: DeliveryAttempt,
  retry: DeliveryAttempt | null,
  paused: boolean,
): Promise<void> {
  try {
    const userResult = await pool.query<{ email: string }>(
      "SELECT email FROM users WHERE id = $1",
      [webhook.ownerUserId],
    );
    if (userResult.rows.length === 0) return;

    // The host only. A Discord or Slack address carries its token in the
    // path, and an inbox is forwarded, archived and indexed.
    const emailContent = await webhookDeliveryFailedEmail(
      await resolveRecipientLocale({ userId: webhook.ownerUserId }),
      URL.canParse(url) ? new URL(url).origin : "",
      {
        firstStatus: first.httpStatus,
        retryStatus: retry?.httpStatus ?? null,
        retried: retry !== null,
        pauseAfter: FAILURE_PAUSE_THRESHOLD,
        paused,
        manageUrl: `${APP_URL}${ROUTES.ALERTS}`,
        teammateScan: webhook.teammateScan === true,
      },
    );
    await sendNotificationEmail({
      userId: webhook.ownerUserId,
      userEmail: userResult.rows[0].email,
      type: "webhook_failures",
      emailContent,
    });
  } catch (err) {
    console.error(`[${APP_NAME}] Failed to send webhook failure notification`, {
      webhookId: webhook.id,
      error: err instanceof Error ? err.message : String(err),
    });
  }
}

/**
 * Delivers one webhook payload with a single retry: on a network error, a
 * timeout, a 408, a 429 or a 5xx, wait RETRY_DELAY_MS and try exactly once
 * more (isRetryable says why the other answers are final). Every attempt gets
 * its own webhook_deliveries row -- that's the fix for a receiver returning 500
 * being invisible. If the event still fails, it counts toward the webhook's
 * failure streak: the first failure of a streak sends the webhook_failures
 * email, and FAILURE_PAUSE_THRESHOLD in a row pauses the webhook. This is
 * intentionally not a backoff/retry-queue system: a fire-and-forget scan
 * notification doesn't need guaranteed delivery, just visibility when it
 * fails.
 *
 * `deliveryId` is the X-VulnRadar-Delivery value both attempts share. A caller
 * whose body carries an envelope passes the envelope's id, so the header and
 * the body agree.
 */
export async function deliverWebhook(
  webhook: WebhookDeliveryTarget,
  eventType: string,
  body: string,
  deliveryId: string = randomUUID(),
): Promise<void> {
  // FEATURE_WEBHOOKS gated only registration (POST /api/v3/webhooks), never
  // delivery, so turning the feature off left every already-registered
  // endpoint receiving POSTs forever. Checked here rather than at the call
  // site so every future producer inherits the kill switch, matching the
  // way POSTURE_DIGEST_ENABLED gates its own worker.
  if (!(await getSetting("FEATURE_WEBHOOKS"))) return;

  // An address that did not decrypt is not retried and not emailed about: a
  // second attempt reads the same ciphertext, and the failure email would
  // name no address. The delivery log row is what the owner sees.
  const url = webhook.url;
  if (!url) {
    await logDelivery(webhook.id, eventType, {
      ok: false,
      httpStatus: null,
      responseSnippet:
        "Not sent: the stored address could not be decrypted. Edit the webhook and save its URL again.",
    });
    return;
  }

  // Decrypted once for both attempts rather than per attempt: the retry
  // signs the identical bytes with the identical secret, so a second
  // decrypt would only be extra work on the failure path.
  const signingSecret = readWebhookSecret(webhook.secret);
  const delivery = { id: deliveryId, event: eventType };

  const first = await attemptDelivery(url, body, signingSecret, {
    ...delivery,
    attempt: 1,
  });
  await logDelivery(webhook.id, eventType, first);
  if (first.ok) {
    await recordDeliverySuccess(webhook.id);
    return;
  }

  let retry: DeliveryAttempt | null = null;
  if (isRetryable(first)) {
    await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));

    retry = await attemptDelivery(url, body, signingSecret, {
      ...delivery,
      attempt: 2,
    });
    await logDelivery(webhook.id, eventType, retry);
    if (retry.ok) {
      await recordDeliverySuccess(webhook.id);
      return;
    }
  }

  // The event failed. Only the first failure of a streak emails: a receiver
  // that stays down used to mail the owner on every scan, which taught people
  // to turn the alert off. A 410 is the exception, because it pauses the
  // webhook and the owner should hear why.
  const gone = (retry ?? first).httpStatus === 410;
  const streak = await recordDeliveryFailure(webhook.id, gone);
  if (streak === 1 || (gone && streak !== null)) {
    await notifyDeliveryFailed(webhook, url, first, retry, gone);
  }
}
