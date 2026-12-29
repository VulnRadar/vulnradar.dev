import { NextResponse, NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { getSession } from "@/lib/auth";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { resetApiKeyBinding } from "@/lib/api/api-keys";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { emitAuditEvent } from "@/lib/audit/record";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { apiKeyBindingResetEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";

/**
 * Clear the IP a key pinned itself to on first use under
 * API_KEY_IP_BINDING_ENABLED. Rotating the key was previously the only way
 * out of a binding mismatch, which forces every consumer of that key to be
 * reconfigured for what is usually just "the CI runner got a different
 * address this morning" (AUDIT-011#drift-27).
 *
 * The next successful request re-adopts whichever subnet it comes from, so
 * this is a recovery action, not a way to disable the feature.
 */
export const POST = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ id: string }> },
  ) => {
    const session = await getSession();
    if (!session) {
      return NextResponse.json(
        { error: ERROR_MESSAGES.UNAUTHORIZED },
        { status: 401 },
      );
    }
    // Clearing the binding lets the key's next caller, from anywhere, pin it
    // to a new address: a security control the customer set, removed.
    const refused = refuseWhileImpersonating(
      session,
      "Resetting an API key's IP binding",
    );
    if (refused) return refused;

    const { id } = await params;
    const keyId = parseIdParam(id);
    if (keyId === null) {
      return NextResponse.json({ error: "Invalid key ID" }, { status: 400 });
    }

    const reset = await resetApiKeyBinding(keyId, session.userId);
    if (!reset) {
      return NextResponse.json(
        { error: "Key not found or already revoked" },
        { status: 404 },
      );
    }

    const ip = await getClientIp();
    emitAuditEvent({
      event: "api_key.binding_reset",
      adminId: session.userId,
      targetUserId: session.userId,
      targetRef: keyId,
      ip,
      metadata: { keyPrefix: reset.key_prefix, name: reset.name },
    });

    // A binding VIOLATION already emails (lib/api/api-keys.ts). Deliberately
    // switching the control off did not, which is the wrong way round: one is a
    // request that failed, the other is a security control being removed.
    void (async () => {
      try {
        await sendNotificationEmail({
          userId: session.userId,
          userEmail: session.email,
          type: "api_keys",
          emailContent: await apiKeyBindingResetEmail(
            await resolveRecipientLocale({ userId: session.userId }),
            reset.name,
            {
              ipAddress: ip || "Unknown",
              userAgent: await getUserAgent(),
            },
          ),
        });
      } catch (err) {
        console.error("Failed to send API key binding reset notice:", err);
      }
    })();

    return NextResponse.json({ success: true });
  },
);
