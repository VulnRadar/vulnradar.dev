import { NextResponse, NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { parseIdParam } from "@/lib/api/path-id";
import { getSession } from "@/lib/auth";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import {
  rotateApiKey,
  getUserApiKeys,
  UNLIMITED_API_KEY_DAILY_LIMIT,
} from "@/lib/api/api-keys";
import { ERROR_MESSAGES } from "@/lib/config/constants";
import { getUserPlanLimits } from "@/lib/billing/plan-limits";
import { getClientIp } from "@/lib/api/request-utils";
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
    // Rotation hands back a fresh secret for the customer's integration and
    // breaks the one they deployed.
    const refused = refuseWhileImpersonating(session, "Rotating an API key");
    if (refused) return refused;

    const { id } = await params;
    const keyId = parseIdParam(id);
    if (keyId === null) {
      return NextResponse.json({ error: "Invalid key ID" }, { status: 400 });
    }

    // Get key details before rotating
    const keys = await getUserApiKeys(session.userId);
    const keyToRotate = keys.find(
      (k: { id: number; revoked_at: string | null }) =>
        k.id === keyId && !k.revoked_at,
    );

    if (!keyToRotate) {
      return NextResponse.json(
        { error: "Key not found or already revoked" },
        { status: 404 },
      );
    }

    // billing: resolve the admin-configurable per-plan request quota (falls
    // back to unlimited only when billing is off -- a staff caller with no
    // higher plan resolves to the Pro Supporter plan's real limit), same source of
    // truth POST /api/v3/keys uses when a key is first created.
    const planLimits = await getUserPlanLimits(session.userId);
    const dailyLimit = planLimits ? planLimits.apiRequestsPerDay : -1;

    // Rotate the key. As at creation, this only refreshes the stored
    // snapshot in api_keys.daily_limit; enforcement resolves the owner's
    // current plan on every request now, so a rotation is no longer how a
    // plan change reaches the key.
    const newKey = await rotateApiKey(
      keyId,
      session.userId,
      dailyLimit === -1 ? UNLIMITED_API_KEY_DAILY_LIMIT : dailyLimit,
    );
    if (!newKey) {
      return NextResponse.json(
        { error: "Failed to rotate key" },
        { status: 500 },
      );
    }

    emitAuditEvent({
      event: "api_key.rotated",
      adminId: session.userId,
      targetUserId: session.userId,
      targetRef: keyId,
      ip: await getClientIp(),
      metadata: { keyPrefix: newKey.key_prefix, name: newKey.name },
    });

    // Notification email (apiKeyRotationEmail, not apiKeyCreatedEmail -- a
    // rotation is not a first-time key creation) is now sent from inside
    // rotateApiKey() itself (lib/api/api-keys.ts), so every caller of that
    // function gets it consistently instead of only this route remembering to.

    return NextResponse.json({
      success: true,
      key: {
        id: newKey.id,
        key_prefix: newKey.key_prefix,
        name: newKey.name,
        daily_limit: newKey.daily_limit,
        created_at: newKey.created_at,
        raw_key: newKey.raw_key,
        scopes: newKey.scopes,
      },
    });
  },
);
