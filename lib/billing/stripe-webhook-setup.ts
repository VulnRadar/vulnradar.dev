import "server-only";

import type Stripe from "stripe";
import { getStripe } from "./stripe";
import { REQUIRED_EVENTS } from "./stripe-webhook-events";
import { getSetting } from "@/lib/config/runtime-config";
import { runtimeEnvAppUrl } from "@/lib/config/server-app-url";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import { APP_NAME } from "@/lib/config/constants";

type WebhookEvent = Parameters<
  Stripe["webhookEndpoints"]["create"]
>[0]["enabled_events"][number];

// The list itself lives in ./stripe-webhook-events, which carries no
// `server-only` marker and no Stripe/database imports, so
// /docs/self-hosting/production can render it instead of keeping a
// hand-written copy that goes stale. See that file's header.
export { REQUIRED_EVENTS };

/**
 * Ensures a webhook endpoint exists for this app instance.
 * Creates one if it doesn't exist, or returns existing webhook info.
 *
 * This function is idempotent - safe to call multiple times.
 */
export async function ensureStripeWebhook(): Promise<{
  success: boolean;
  webhookId?: string;
  error?: string;
  alreadyExists?: boolean;
}> {
  // Skip if billing is disabled
  const billingEnabled = await getSetting("BILLING_ENABLED");
  if (!billingEnabled) {
    return { success: true, error: "Billing is disabled - webhook not needed" };
  }

  // Check required env vars
  const secretKey = process.env.STRIPE_SECRET_KEY;
  // The running environment, not process.env.NEXT_PUBLIC_APP_URL: Next inlines
  // that at build, and the published image is built with it empty, so every
  // pulled image would report it unset however the container was started.
  const appUrl = runtimeEnvAppUrl();

  if (!secretKey) {
    return { success: false, error: "STRIPE_SECRET_KEY is not set" };
  }

  if (!appUrl) {
    return { success: false, error: "NEXT_PUBLIC_APP_URL is not set" };
  }

  const webhookUrl = `${appUrl}${FROZEN.STRIPE_WEBHOOK}`;

  const stripe = getStripe();
  if (!stripe) {
    return { success: false, error: "Stripe is not configured" };
  }

  try {
    // List existing webhooks to check if ours already exists
    const lookupLimit = await getSetting("BILLING_STRIPE_WEBHOOK_LOOKUP_LIMIT");
    const existingWebhooks = await stripe.webhookEndpoints.list({
      limit: lookupLimit,
    });

    const existingWebhook = existingWebhooks.data.find(
      (wh) => wh.url === webhookUrl && wh.status === "enabled",
    );

    // An endpoint made before 4.0 points at the v3 address. Moving it keeps
    // its signing secret, where creating a second one would deliver every
    // event twice and sign half of them with a secret this app does not hold.
    const oldUrl = `${appUrl}${V3_ADDRESSES.STRIPE_WEBHOOK}`;
    const oldWebhook = existingWebhook
      ? undefined
      : existingWebhooks.data.find(
          (wh) => wh.url === oldUrl && wh.status === "enabled",
        );
    if (oldWebhook) {
      const moved = await stripe.webhookEndpoints.update(oldWebhook.id, {
        url: webhookUrl,
        enabled_events: REQUIRED_EVENTS as unknown as WebhookEvent[],
      });
      return { success: true, webhookId: moved.id, alreadyExists: true };
    }

    if (existingWebhook) {
      // Webhook already exists - check if it has all required events
      const hasAllEvents = REQUIRED_EVENTS.every((event) =>
        existingWebhook.enabled_events?.includes(event as WebhookEvent),
      );

      if (hasAllEvents) {
        return {
          success: true,
          webhookId: existingWebhook.id,
          alreadyExists: true,
        };
      }

      // Update webhook to include all required events
      const updated = await stripe.webhookEndpoints.update(existingWebhook.id, {
        enabled_events: REQUIRED_EVENTS as unknown as WebhookEvent[],
      });

      return {
        success: true,
        webhookId: updated.id,
        alreadyExists: true,
      };
    }

    // Create new webhook endpoint
    const newWebhook = await stripe.webhookEndpoints.create({
      url: webhookUrl,
      enabled_events: REQUIRED_EVENTS as unknown as WebhookEvent[],
      description: `${APP_NAME} billing webhook - auto-created for ${appUrl}`,
    });

    // newWebhook.secret is dropped here on purpose: the admin reads it from
    // the Stripe dashboard, so no response or log of this app ever holds it.
    return {
      success: true,
      webhookId: newWebhook.id,
      alreadyExists: false,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unknown error";
    console.error("[Stripe Webhook Setup] Error:", message);
    return { success: false, error: message };
  }
}
