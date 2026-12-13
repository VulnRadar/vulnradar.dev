import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { randomBytes } from "node:crypto";
import { getSession } from "@/lib/auth";
import pool from "@/lib/database/db";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { encryptWebhookSecret, readWebhookUrl } from "@/lib/webhooks/secret";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { webhookSecretRotatedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";

/**
 * POST /api/v3/webhooks/[id]/rotate-secret: issue a new HMAC signing
 * secret for an existing webhook, in place, same row and same id.
 *
 * Before this existed, webhooks.secret was returned once at creation
 * (app/api/v3/webhooks/route.ts) and no UPDATE could ever set it, so a
 * leaked signing secret could only be dealt with by deleting the webhook
 * and creating a new one -- which changes the id and breaks the consumer's
 * configuration for what should be a credential swap (AUDIT-011#drift-26).
 * This mirrors the API key rotate flow: new secret, shown once, never
 * selected by GET.
 *
 * Owner-only, not merely team-write. A team member with write access can
 * edit or pause a webhook (see PATCH in the sibling route), but rotating
 * the secret invalidates every signature the consumer is verifying, which
 * is the same ownership-level decision as re-homing the webhook to another
 * team.
 */
export const POST = withErrorHandling(
  async (
    _request: NextRequest,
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

    const secret = randomBytes(32).toString("hex");

    // Scoped to user_id in the statement itself: there is no read-only
    // variant of this action, so a caller who is not the owner gets the same
    // 404 they would get for an id that does not exist.
    //
    // The column stores ciphertext (AUDIT-009#webhook-01); the plaintext is
    // attached to the response below rather than read back through RETURNING,
    // which would hand the caller the ciphertext instead of the new secret.
    const result = await pool.query(
      `UPDATE webhooks SET secret = $1
      WHERE id = $2 AND user_id = $3
      RETURNING id, url, url_encrypted, name, type, active, created_at`,
      [encryptWebhookSecret(secret), id, session.userId],
    );

    if (result.rows.length === 0) {
      return NextResponse.json({ error: "Webhook not found" }, { status: 404 });
    }

    // The url column is '' once the address is encrypted (enc-2). Only the
    // owner reaches this line, and the answer has always carried the URL.
    const { url_encrypted: _ciphertext, ...row } = result.rows[0];
    const rotated = { ...row, url: readWebhookUrl(result.rows[0]) };

    // Creating and deleting a webhook both email; rotating its secret did not,
    // and it is the change with the largest blast radius of the three: every
    // receiver verifying signatures starts rejecting deliveries the instant this
    // returns.
    void (async () => {
      try {
        await sendNotificationEmail({
          userId: session.userId,
          userEmail: session.email,
          type: "webhooks",
          emailContent: await webhookSecretRotatedEmail(
            await resolveRecipientLocale({ userId: session.userId }),
            rotated.name || rotated.url || "",
            {
              ipAddress: (await getClientIp()) || "Unknown",
              userAgent: await getUserAgent(),
            },
          ),
        });
      } catch (err) {
        console.error("Failed to send webhook secret rotation notice:", err);
      }
    })();

    return NextResponse.json({ ...rotated, secret });
  },
);
