"use client";

import {
  Elements,
  PaymentElement,
  useElements,
  useStripe,
} from "@stripe/react-stripe-js";
import { loadStripe, type StripeElementLocale } from "@stripe/stripe-js";
import { Loader2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import { createTrialSetup, startTrialCheckout } from "@/app/actions/stripe";
import { useFormatters } from "@/lib/i18n/hooks";
import type { Formatters } from "@/lib/i18n/format";
import { PaymentFormSkeleton, stripeAppearance } from "./checkout-status";
import { usePaymentSubmit } from "./use-payment-submit";
import {
  BillingAddressElement,
  useSavedBilling,
  type SavedBilling,
} from "./billing-address";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

/**
 * The reasons the server can refuse a trial with (lib/billing/trial-eligibility.ts).
 * Its own sentences are English, so the page words each of these itself in the
 * reader's language; a reason this list does not know reads as the generic one.
 */
const REFUSAL_REASONS = [
  "trials_off",
  "unverified",
  "disabled",
  "staff",
  "impersonating",
  "gifted",
  "paid_before",
  "disposable_email",
  "used_account",
  "used_email",
  "used_card",
] as const;

export type TrialRefusalReason = (typeof REFUSAL_REASONS)[number] | "unknown";

export function toRefusalReason(value: unknown): TrialRefusalReason {
  return (REFUSAL_REASONS as readonly string[]).includes(value as string)
    ? (value as TrialRefusalReason)
    : "unknown";
}

/** Two decimals always: "$0.00" and "$10.00" are the figures this page promises. */
export function formatUsdExact(cents: number, fmt: Formatters): string {
  return (
    fmt.number(cents / 100, {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }) ?? `$${(cents / 100).toFixed(2)}`
  );
}

/** When the first payment is taken if nothing is cancelled: the start plus the trial days. */
export function trialChargeDate(days: number, from: number = Date.now()): Date {
  return new Date(from + days * 86_400_000);
}

/**
 * The sentence the whole trial rests on: nothing today, and what is charged
 * when, unless the person cancels first. The amount is the first paid invoice,
 * so a referral discount is already taken off it.
 */
export function TrialSummary({
  days,
  planName,
  interval,
  firstChargeCents,
  className,
}: {
  days: number;
  planName: string;
  interval: "month" | "year";
  firstChargeCents: number;
  className?: string;
}) {
  const t = useTranslations("billing");
  const fmt = useFormatters();
  return (
    <p data-qa="trial-summary" className={className}>
      {t("trial.summary", {
        today: formatUsdExact(0, fmt),
        date: fmt.date(trialChargeDate(days)) ?? "",
        price: formatUsdExact(firstChargeCents, fmt),
        plan: planName,
        interval: t(
          interval === "year"
            ? "trial.intervalYearly"
            : "trial.intervalMonthly",
        ),
      })}
    </p>
  );
}

/**
 * A refusal the page can word sends the reader to the paid checkout with its
 * reason. card_not_confirmed and stripe_failed are failures to try again.
 */
function deniedReason(reason: string): TrialRefusalReason | null {
  const known = toRefusalReason(reason);
  return known === "unknown" ? null : known;
}

function TrialForm({
  productId,
  days,
  saved,
  onStarted,
  onRefused,
}: {
  productId: string;
  days: number;
  saved: SavedBilling;
  onStarted: () => void;
  onRefused: (reason: TrialRefusalReason) => void;
}) {
  const t = useTranslations("billing");
  const stripe = useStripe();
  const elements = useElements();
  const { ready, isProcessing, error, fail, begin, validateCard } =
    usePaymentSubmit();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!begin() || !stripe || !elements) return;
    // The card is checked before anything exists on Stripe's side, the way
    // the paid checkout does it.
    const billing = await validateCard();
    if (!billing) return;

    try {
      const setup = await createTrialSetup(productId, billing);
      if (!setup.ok) {
        const reason = deniedReason(setup.reason);
        if (reason) onRefused(reason);
        else fail(t("trial.startFailed"));
        return;
      }

      // The card is verified here, with nothing charged. Access is only
      // granted below, after the server has judged eligibility with this
      // card's fingerprint.
      const { error: confirmError, setupIntent } = await stripe.confirmSetup({
        elements,
        clientSecret: setup.clientSecret,
        confirmParams: { return_url: window.location.href },
        redirect: "if_required",
      });
      if (confirmError) {
        fail(confirmError.message ?? t("errors.stripeSilent"));
        return;
      }
      if (setupIntent?.status !== "succeeded") {
        fail(t("trial.cardNotVerified"));
        return;
      }

      const started = await startTrialCheckout(productId, setupIntent.id);
      if (!started.ok) {
        const reason = deniedReason(started.reason);
        if (reason) onRefused(reason);
        else if (started.reason === "card_not_confirmed") {
          fail(t("trial.cardNotVerified"));
        } else fail(t("trial.startFailed"));
        return;
      }
      onStarted();
    } catch {
      // Not the server's sentence: it is English.
      fail(t("trial.startFailed"));
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      {/* The SetupIntent is made for cards only (the server decides), so card leads. */}
      <PaymentElement
        options={{ layout: "tabs", paymentMethodOrder: ["card"] }}
      />
      <BillingAddressElement saved={saved} />
      {error && <InlineAlert tone="error">{error}</InlineAlert>}
      <Button
        type="submit"
        data-qa="trial-start"
        disabled={!ready || isProcessing}
        className="w-full h-11 gap-2"
        size="lg"
      >
        {isProcessing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("trial.starting")}
          </>
        ) : (
          t("trial.start", { days })
        )}
      </Button>
      <p className="text-xs text-muted-foreground text-center">
        {t("trial.cardNote")}
      </p>
    </form>
  );
}

/**
 * The card step of a trial: Elements in setup mode, so the card is collected
 * and verified without a charge, then the server starts the trial. The client
 * never sends a price, a length, a fingerprint or a discount.
 */
export function TrialCheckout({
  productId,
  days,
  onStarted,
  onRefused,
}: {
  productId: string;
  days: number;
  onStarted: () => void;
  onRefused: (reason: TrialRefusalReason) => void;
}) {
  const { resolvedTheme } = useTheme();
  const locale = useLocale();
  const saved = useSavedBilling();

  // resolvedTheme is undefined until next-themes mounts client-side; waiting
  // for it avoids flashing the wrong-themed Stripe form. The saved address is
  // waited for too: the Address Element reads it only on mount.
  if (resolvedTheme === undefined || saved === undefined) {
    return <PaymentFormSkeleton />;
  }

  const isDark = resolvedTheme === "dark";
  return (
    <Elements
      key={isDark ? "dark" : "light"}
      stripe={stripePromise}
      options={{
        mode: "setup",
        currency: "usd",
        setupFutureUsage: "off_session",
        appearance: stripeAppearance(isDark),
        locale: locale as StripeElementLocale,
      }}
    >
      <TrialForm
        productId={productId}
        days={days}
        saved={saved}
        onStarted={onStarted}
        onRefused={onRefused}
      />
    </Elements>
  );
}
