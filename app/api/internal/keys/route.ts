import { NextRequest } from "next/server";
import { getSession } from "@/lib/auth";
import {
  generateApiKey,
  getUserApiKeys,
  UNLIMITED_API_KEY_DAILY_LIMIT,
} from "@/lib/api/api-keys";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { apiKeyCreatedEmail } from "@/lib/email/email";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import {
  ApiResponse,
  parseBody,
  Validate,
  withErrorHandling,
} from "@/lib/api/api-utils";
import { getClientIp, getUserAgent } from "@/lib/api/request-utils";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { ERROR_MESSAGES, DEFAULT_NEW_KEY_SCOPES } from "@/lib/config/constants";
import { getSetting } from "@/lib/config/runtime-config";
import {
  getUserPlanLimits,
  withinPlanLimit,
  planLimitMessage,
} from "@/lib/billing/plan-limits";
import { ALL_API_KEY_SCOPES, type ApiKeyScope } from "@/lib/api/api-key-scopes";
import { refuseWhileImpersonating } from "@/lib/auth/impersonation-guard";
import { emitAuditEvent } from "@/lib/audit/record";
import {
  API_KEY_LIFETIME_DAYS,
  parseApiKeyLifetime,
} from "@/lib/api/api-key-lifetime";

export const GET = withErrorHandling(async () => {
  const session = await getSession();
  if (!session) {
    return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  }

  const keys = await getUserApiKeys(session.userId);
  return ApiResponse.success({ keys });
});

export const POST = withErrorHandling(async (request: NextRequest) => {
  const session = await getSession();
  if (!session) {
    return ApiResponse.unauthorized(ERROR_MESSAGES.UNAUTHORIZED);
  }
  // A key keeps working after the impersonation that minted it has ended,
  // with nothing tying it to the staff member who did.
  const refused = refuseWhileImpersonating(session, "Creating an API key");
  if (refused) return refused;

  if (!(await getSetting("FEATURE_API_KEYS"))) {
    return ApiResponse.forbidden("API keys are disabled on this deployment.");
  }

  // abuse: minting an API key is the one credential-creating action here that
  // had no limiter at all, and the credential it creates outlives the session
  // that created it: DELETE /api/v3/auth/sessions and a password change both
  // clear sessions and device_trust and neither touches api_keys. So a
  // briefly-held session cookie could be turned into as many long-lived keys
  // as the plan allows, as fast as the loop runs (AUDIT-012#auth-08). Keyed
  // on user AND client IP, reusing the login limiter's admin-configurable
  // numbers so an operator tightening login also tightens this.
  const keyIp = await getClientIp();
  const createRl = await checkRateLimit({
    key: `keys-create:${session.userId}:${keyIp}`,
    ...RATE_LIMITS.login,
  });
  if (!createRl.allowed) {
    return ApiResponse.tooManyRequests(
      "Too many API key creation attempts. Please try again later.",
      createRl.retryAfterSeconds,
    );
  }

  const parsed = await parseBody<{
    name?: string;
    scopes?: unknown;
    expiresInDays?: unknown;
  }>(request);
  if (!parsed.success) return ApiResponse.badRequest(parsed.error);

  // Optional. A key that never expires stays the default, so a script written
  // before this existed keeps working, and a value outside the offered set is
  // refused rather than read as never.
  const expiresInDays = parseApiKeyLifetime(parsed.data.expiresInDays);
  if (expiresInDays === undefined) {
    return ApiResponse.badRequest(
      `expiresInDays must be one of: ${API_KEY_LIFETIME_DAYS.join(", ")} or "never"`,
    );
  }
  const name = (parsed.data.name?.trim() || "Default").slice(0, 100);

  const nameError = Validate.string(name, "Key name", 1, 100);
  if (nameError) return ApiResponse.badRequest(nameError);

  // scoping: defaults to scan:write + scan:read (not scan:delete) when the
  // caller doesn't specify scopes at all -- a non-destructive default for a
  // freshly created integration token. An explicit scopes array must be
  // non-empty and contain only known scope strings; a key with literally
  // zero capabilities is a UI bug, not a valid state, so that's rejected
  // rather than silently accepted.
  let scopes: ApiKeyScope[] = DEFAULT_NEW_KEY_SCOPES;
  if (parsed.data.scopes !== undefined) {
    const requested = parsed.data.scopes;
    const isValid =
      Array.isArray(requested) &&
      requested.every(
        (s): s is ApiKeyScope =>
          typeof s === "string" && (ALL_API_KEY_SCOPES as string[]).includes(s),
      );
    if (!isValid) {
      return ApiResponse.badRequest(
        `scopes must be an array containing only: ${ALL_API_KEY_SCOPES.join(", ")}`,
      );
    }
    if (requested.length === 0) {
      return ApiResponse.badRequest("Select at least one scope for this key.");
    }
    scopes = Array.from(new Set(requested)) as ApiKeyScope[];
  }

  const existing = await getUserApiKeys(session.userId);
  const activeKeys = existing.filter(
    (k: { revoked_at: string | null }) => !k.revoked_at,
  );

  const planLimits = await getUserPlanLimits(session.userId);
  if (planLimits && !withinPlanLimit(activeKeys.length, planLimits.apiKeys)) {
    return ApiResponse.badRequest(
      planLimits.apiKeys === 0
        ? planLimitMessage("API keys", planLimits.apiKeys)
        : `${planLimitMessage("API keys", planLimits.apiKeys)} Rotate an existing key instead.`,
    );
  }

  // billing: reuse the plan limits already resolved above instead of a
  // second, separate lookup. planLimits is null only when billing is off
  // (unlimited here too) -- a staff caller now resolves to the Pro
  // Supporter plan's real apiRequestsPerDay, not null.
  //
  // What this writes into api_keys.daily_limit is only the creation-time
  // snapshot. Enforcement no longer reads that column: validateApiKey
  // resolves the owner's CURRENT plan allowance on every request, because
  // nothing ever updated the column on a plan change (see
  // resolveKeyDailyLimit in lib/api/api-keys.ts).
  const dailyLimit = planLimits ? planLimits.apiRequestsPerDay : -1;

  const overLimitMessage = () =>
    planLimits && planLimits.apiKeys !== 0
      ? `${planLimitMessage("API keys", planLimits.apiKeys)} Rotate an existing key instead.`
      : planLimitMessage("API keys", planLimits?.apiKeys ?? 0);

  const key = await generateApiKey(
    session.userId,
    name,
    dailyLimit === -1 ? UNLIMITED_API_KEY_DAILY_LIMIT : dailyLimit,
    scopes,
    planLimits && planLimits.apiKeys !== -1 ? planLimits.apiKeys : null,
    expiresInDays,
  );
  if (!key) {
    // The cap held inside the INSERT: another request took the last slot
    // between the count above and the write. Same answer the count gives.
    return ApiResponse.badRequest(overLimitMessage());
  }

  emitAuditEvent({
    event: "api_key.created",
    adminId: session.userId,
    targetUserId: session.userId,
    targetRef: key.id,
    ip: keyIp,
    metadata: { keyPrefix: key.key_prefix, name },
  });

  // Send notification email in background
  const ip = await getClientIp();
  const userAgent = await getUserAgent();
  const emailContent = await apiKeyCreatedEmail(
    await resolveRecipientLocale({ userId: session.userId }),
    name,
    key.key_prefix,
    {
      ipAddress: ip,
      userAgent,
    },
  );

  setImmediate(() => {
    sendNotificationEmail({
      userId: session.userId,
      userEmail: session.email,
      type: "api_keys",
      emailContent,
    }).catch((err) =>
      console.error(
        "[Email Error] Failed to send API key created notification:",
        err,
      ),
    );
  });

  return ApiResponse.success({ key }, 201);
});
