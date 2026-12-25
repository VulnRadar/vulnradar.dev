"use server";

import { getSession } from "@/lib/auth/auth";
import { throwIfImpersonating } from "@/lib/auth/impersonation-guard";
import { getStripe } from "@/lib/billing/stripe";
import {
  DONATION_PURPOSE,
  isDonationAmount,
  takesDonations,
} from "@/lib/billing/donation";
import { APP_URL, TURNSTILE_ENABLED } from "@/lib/config/constants";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import { isValidEmailAddress } from "@/lib/api/api-utils";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { verifyTurnstile } from "@/lib/auth/turnstile";
import { logError } from "@/lib/logging/log";

/** A code, not a sentence: the form says it in the reader's language. */
export type DonationStart =
  | { ok: true; clientSecret: string }
  | {
      ok: false;
      reason: "closed" | "amount" | "email" | "tooMany" | "botCheck" | "failed";
    };

/**
 * Starts a one-time donation. No account is needed, so unlike the purchases in
 * ./stripe.ts nothing here is tied to a user or a Stripe customer, and the
 * abuse controls are the ones the contact form has: a per-address limit and
 * the bot check, both before Stripe is asked for anything.
 *
 * Stripe emails the receipt to `email` itself. We store neither.
 */
export async function createDonationPaymentIntent(input: {
  amountCents: number;
  email: string;
  turnstileToken: string | null;
}): Promise<DonationStart> {
  const stripe = getStripe();
  if (!stripe || !takesDonations(APP_URL)) {
    return { ok: false, reason: "closed" };
  }

  const amountCents = input?.amountCents;
  if (!isDonationAmount(amountCents)) return { ok: false, reason: "amount" };
  const email = typeof input.email === "string" ? input.email.trim() : "";
  if (email && !isValidEmailAddress(email)) {
    return { ok: false, reason: "email" };
  }

  throwIfImpersonating(await getSession(), "Donating");

  const ip = await getClientIp();
  const limit = await checkRateLimit({
    key: `donate:${rateLimitIpKey(ip)}`,
    ...RATE_LIMITS.contactForm,
  });
  if (!limit.allowed) return { ok: false, reason: "tooMany" };

  if (TURNSTILE_ENABLED) {
    const check = await verifyTurnstile(input.turnstileToken, ip);
    if (!check.ok) return { ok: false, reason: "botCheck" };
  }

  try {
    const intent = await stripe.paymentIntents.create({
      amount: amountCents,
      currency: "usd",
      description: "Donation to VulnRadar",
      metadata: { purpose: DONATION_PURPOSE },
      automatic_payment_methods: { enabled: true },
      ...(email && { receipt_email: email }),
    });
    if (intent.client_secret) {
      return { ok: true, clientSecret: intent.client_secret };
    }
  } catch (err) {
    logError("donate", "could not start a donation", err);
  }
  return { ok: false, reason: "failed" };
}
