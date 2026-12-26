import { NextRequest, NextResponse } from "next/server";
import { ensureStripeWebhook } from "@/lib/billing/stripe-webhook-setup";
import { FROZEN } from "@/lib/api/frozen-paths";
import { parseBody, withErrorHandling } from "@/lib/api/api-utils";
import { getSetting } from "@/lib/config/runtime-config";
import { runtimeEnvAppUrl } from "@/lib/config/server-app-url";
import { requireAdmin } from "@/lib/auth/authorization";
import { refuseWithoutStaffStepUp } from "@/lib/auth/staff-step-up";
import { ERROR_MESSAGES } from "@/lib/config/constants";

export const dynamic = "force-dynamic";

/**
 * Where an admin reads the signing secret. This route never returns it, not
 * even for an endpoint it has just created: a response body ends up in
 * browser history, proxy logs and terminal scrollback, and the secret is what
 * lets anyone forge a payment event.
 */
const SIGNING_SECRET_HELP =
  "In the Stripe dashboard open Developers > Webhooks, select this endpoint, reveal its Signing secret and set it as STRIPE_WEBHOOK_SECRET in this server's environment, then restart the server.";

/**
 * POST /api/internal/stripe/setup-webhook
 *
 * Ensures the Stripe webhook endpoint exists for this app instance, creating
 * it when it does not. Idempotent. A POST, not a GET: a GET was reachable by
 * a top-level navigation from any site, which carries the lax session cookie
 * and skips the Origin check, so an admin visiting a hostile page created
 * live Stripe objects. Admin only, behind the password and a second factor.
 */
export const POST = withErrorHandling(async (request: NextRequest) => {
  // requireAdmin, not a hand-rolled `role !== "admin"`: that skipped
  // ENFORCE_STAFF_2FA and locked out super_admin. 403 for both "no session"
  // and "not an admin", since requireAdmin does not tell them apart.
  const admin = await requireAdmin();
  if (!admin) {
    return NextResponse.json(
      { error: ERROR_MESSAGES.FORBIDDEN },
      { status: 403 },
    );
  }

  const parsed = await parseBody<Record<string, unknown>>(request);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error }, { status: 400 });
  }
  const refused = await refuseWithoutStaffStepUp(
    admin.userId,
    parsed.data,
    "Stripe webhook setup",
  );
  if (refused) return refused;

  const hasWebhookSecret = !!process.env.STRIPE_WEBHOOK_SECRET;

  if (hasWebhookSecret) {
    return NextResponse.json({
      success: true,
      message: "Webhook is configured",
      configured: true,
    });
  }

  // Admin is authenticated - proceed with setup
  const billingEnabled = await getSetting("BILLING_ENABLED");
  if (!billingEnabled) {
    return NextResponse.json({
      success: true,
      message: "Billing is disabled in config.yaml - webhook setup skipped",
      billingEnabled: false,
    });
  }

  // Read at run time, for the reason given in ensureStripeWebhook.
  const appUrl = runtimeEnvAppUrl();
  const hasSecretKey = !!process.env.STRIPE_SECRET_KEY;

  if (!hasSecretKey) {
    return NextResponse.json(
      {
        success: false,
        error: "STRIPE_SECRET_KEY environment variable is not set",
        billingEnabled,
      },
      { status: 500 },
    );
  }

  if (!appUrl) {
    return NextResponse.json(
      {
        success: false,
        error: "NEXT_PUBLIC_APP_URL environment variable is not set",
        billingEnabled,
      },
      { status: 500 },
    );
  }

  const result = await ensureStripeWebhook();

  if (!result.success) {
    return NextResponse.json(
      {
        success: false,
        error: result.error,
        billingEnabled,
      },
      { status: 500 },
    );
  }

  return NextResponse.json({
    success: true,
    billingEnabled,
    webhookUrl: `${appUrl}${FROZEN.STRIPE_WEBHOOK}`,
    webhookId: result.webhookId,
    alreadyExists: result.alreadyExists,
    webhookSecretConfigured: false,
    message: `${result.alreadyExists ? "The webhook endpoint already exists in Stripe." : "Created the webhook endpoint in Stripe."} ${SIGNING_SECRET_HELP}`,
  });
});
