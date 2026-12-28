import { NextResponse, NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { getSession } from "@/lib/auth";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { revokeApiKey, getUserApiKeys } from "@/lib/api/api-keys";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { apiKeyDeletedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { emitAuditEvent } from "@/lib/audit/record";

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
    // Revoking breaks whatever the customer wired the key into, and only they
    // know what that is.
    const refused = refuseWhileImpersonating(session, "Revoking an API key");
    if (refused) return refused;

    const { id } = await params;
    const keyId = parseIdParam(id);
    if (keyId === null) {
      return NextResponse.json({ error: "Invalid key ID" }, { status: 400 });
    }

    // Get key details before revoking for the email
    const keys = await getUserApiKeys(session.userId);
    const keyToRevoke = keys.find((k: { id: number }) => k.id === keyId);

    const revoked = await revokeApiKey(keyId, session.userId);
    if (!revoked) {
      return NextResponse.json({ error: "Key not found" }, { status: 404 });
    }

    const ip = await getClientIp();
    emitAuditEvent({
      event: "api_key.revoked",
      adminId: session.userId,
      targetUserId: session.userId,
      targetRef: keyId,
      ip,
      metadata: { keyPrefix: keyToRevoke?.key_prefix, name: keyToRevoke?.name },
    });

    // Send notification email
    if (keyToRevoke) {
      const userAgent = (await getUserAgent()) || "Unknown";
      const emailContent = await apiKeyDeletedEmail(
        await resolveRecipientLocale({ userId: session.userId }),
        keyToRevoke.name,
        {
          ipAddress: ip || "Unknown",
          userAgent,
        },
      );

      sendNotificationEmail({
        userId: session.userId,
        userEmail: session.email,
        type: "api_keys",
        emailContent,
      }).catch((err) =>
        console.error("Failed to send API key revoked notification:", err),
      );
    }

    return NextResponse.json({ success: true });
  },
);
