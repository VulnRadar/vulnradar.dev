"use client";

import { useCallback, useState } from "react";
import { Elements, PaymentElement } from "@stripe/react-stripe-js";
import { loadStripe, type StripeElementLocale } from "@stripe/stripe-js";
import { Loader2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/config/client-constants";
import {
  createAiCreditPaymentIntent,
  confirmAiCreditPurchase,
  createGithubCreditPaymentIntent,
  confirmGithubCreditPurchase,
  createBrowserbaseCreditPaymentIntent,
  confirmBrowserbaseCreditPurchase,
} from "@/app/actions/stripe";
import { CHECKOUT_CONFIRM_BACKOFF_MS } from "./checkout-confirm";
import { usePaymentSubmit } from "./use-payment-submit";
import {
  CheckoutStatus,
  PaymentFormSkeleton,
  stripeAppearance,
} from "./checkout-status";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  type CreditKind,
  type CreditKindId,
  type CreditTier,
} from "./credit-kinds";
import { useCreditFormat } from "./credit-format";
import {
  BillingAddressElement,
  useSavedBilling,
  type SavedBilling,
} from "./billing-address";
import type { BillingDetails } from "@/lib/billing/billing-details";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

interface CreditFlow {
  createIntent: (
    tierId: string,
    billing: BillingDetails,
  ) => Promise<{ clientSecret: string; paymentIntentId: string }>;
  /** Normalised so the form never has to know whether this balance is counted
   *  in tokens or minutes. */
  confirm: (
    paymentIntentId: string,
  ) => Promise<{ succeeded: boolean; amount: number; balance: number }>;
}

/**
 * The only per-kind thing in this file: which pair of server actions to call.
 *
 * ai-credit-checkout.tsx, github-credit-checkout.tsx and
 * browserbase-credit-checkout.tsx were three ~300 line files that a diff put
 * at four differences each, all of them a noun or one of these two function
 * names. Three copies of a payment flow is three places for the retry ladder,
 * the error copy and the confirmation states to drift apart, on the one code
 * path in the app where drifting apart means charging someone and telling them
 * the wrong thing about it.
 */
const FLOWS: Record<CreditKindId, CreditFlow> = {
  ai: {
    createIntent: createAiCreditPaymentIntent,
    confirm: async (paymentIntentId) => {
      const result = await confirmAiCreditPurchase(paymentIntentId);
      return {
        succeeded: result.succeeded,
        amount: result.tokens,
        balance: result.balance,
      };
    },
  },
  github: {
    createIntent: createGithubCreditPaymentIntent,
    confirm: async (paymentIntentId) => {
      const result = await confirmGithubCreditPurchase(paymentIntentId);
      return {
        succeeded: result.succeeded,
        amount: result.tokens,
        balance: result.balance,
      };
    },
  },
  browser: {
    createIntent: createBrowserbaseCreditPaymentIntent,
    confirm: async (paymentIntentId) => {
      const result = await confirmBrowserbaseCreditPurchase(paymentIntentId);
      // Seconds to minutes at the boundary, once: the balance column is
      // seconds (users.browserbase_credit_seconds_balance) and every surface
      // above this line speaks in minutes.
      return {
        succeeded: result.succeeded,
        amount: result.minutes,
        balance: result.balanceSeconds / 60,
      };
    },
  },
};

type ConfirmStatus = "idle" | "confirming" | "pending";

/**
 * Confirms the purchase directly against Stripe, right after the browser's
 * confirmPayment() resolves: never against our own (possibly stale) database,
 * never dependent on the Stripe webhook having reached this server. Retries on
 * the shared backoff ladder because an async payment method has not
 * necessarily settled the instant confirmPayment() returns.
 */
function useConfirmPurchase(
  kindId: CreditKindId,
  onSuccess: (amount: number, balance: number) => void,
) {
  const [status, setStatus] = useState<ConfirmStatus>("idle");

  const run = useCallback(
    async (paymentIntentId: string) => {
      setStatus("confirming");
      const delays = CHECKOUT_CONFIRM_BACKOFF_MS;
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          const result = await FLOWS[kindId].confirm(paymentIntentId);
          if (result.succeeded) {
            // No local "verified" screen: the page owns the confirmation, and
            // rendering one here as well is how two copies of the same success
            // copy came to exist. This component stays on the "adding your
            // credits" state for the instant before the page replaces it.
            onSuccess(result.amount, result.balance);
            return;
          }
        } catch {
          // Transient error (network blip, Stripe API hiccup): fall through to
          // the retry below instead of giving up.
        }
        if (attempt < delays.length) {
          await new Promise<void>((r) => setTimeout(r, delays[attempt]));
        }
      }
      setStatus("pending");
    },
    [kindId, onSuccess],
  );

  return { status, run };
}

function CheckoutForm({
  kind,
  tier,
  saved,
  onSuccess,
}: {
  kind: CreditKind;
  tier: CreditTier;
  saved: SavedBilling;
  onSuccess: (amount: number, balance: number) => void;
}) {
  const t = useTranslations("billing");
  const { usd, unit } = useCreditFormat();
  const { ready, isProcessing, error, fail, begin, validateCard, confirm } =
    usePaymentSubmit();
  const { status, run } = useConfirmPurchase(kind.id, onSuccess);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!begin()) return;

    // Validate the payment details BEFORE touching Stripe's PaymentIntents
    // API at all: nothing has been created yet at this point, so an invalid
    // card number costs nothing to reject.
    const billing = await validateCard();
    if (!billing) return;

    let paymentIntent: { clientSecret: string; paymentIntentId: string };
    try {
      paymentIntent = await FLOWS[kind.id].createIntent(tier.id, billing);
    } catch {
      // Not the server's sentence: it is English.
      fail(t("errors.startFailed"));
      return;
    }

    const paid = await confirm(
      paymentIntent.clientSecret,
      `/checkout/success?kind=${kind.successKind}`,
      t("credit.notCompleted", { unit: unit(kind.id) }),
    );
    if (paid) await run(paymentIntent.paymentIntentId);
  };

  if (status === "confirming") {
    return (
      <CheckoutStatus
        tone="progress"
        title={t("credit.confirmingTitle", { unit: unit(kind.id) })}
        description={t("confirmingBody")}
        action={
          <Button
            variant="ghost"
            size="sm"
            asChild
            className="text-muted-foreground hover:text-foreground"
          >
            <Link href={`${ROUTES.PROFILE}?tab=billing`}>
              {t("credit.goToBillingNow")}
            </Link>
          </Button>
        }
      />
    );
  }

  if (status === "pending") {
    return (
      <CheckoutStatus
        tone="warning"
        title={t("stillConfirming")}
        description={t("credit.pendingBody")}
        action={
          <Button
            size="lg"
            className="h-11 px-6 gap-2"
            variant="outline"
            asChild
          >
            <Link href={`${ROUTES.PROFILE}?tab=billing`}>
              {t("goToBilling")}
            </Link>
          </Button>
        }
      />
    );
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <PaymentElement options={{ layout: "tabs" }} />
      <BillingAddressElement saved={saved} />
      {error && <InlineAlert tone="error">{error}</InlineAlert>}
      <Button
        type="submit"
        disabled={!ready || isProcessing}
        className="w-full h-11 gap-2"
        size="lg"
      >
        {isProcessing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("takingPayment")}
          </>
        ) : (
          // The amount, on the button that charges it. "Buy tokens" made the
          // reader look back up at the summary to find out what pressing it
          // would cost.
          t("credit.pay", { price: usd(tier.priceInCents) })
        )}
      </Button>
    </form>
  );
}

/** One Stripe Elements checkout for all three credit types. */
export function CreditCheckout({
  kind,
  tier,
  onSuccess,
}: {
  kind: CreditKind;
  tier: CreditTier;
  onSuccess: (amount: number, balance: number) => void;
}) {
  const { resolvedTheme } = useTheme();
  const locale = useLocale();
  const saved = useSavedBilling();

  // resolvedTheme is undefined until next-themes mounts client-side: wait for
  // it rather than flashing the wrong-themed Stripe form. The saved address is
  // waited for too: the Address Element reads it only on mount.
  if (resolvedTheme === undefined || saved === undefined) {
    return <PaymentFormSkeleton />;
  }

  // Stripe renders in an iframe, so it cannot inherit our CSS variables. The
  // Appearance is resolved from the live tokens (see checkout-status.tsx) so a
  // top-up cannot drift into looking like a different app from a subscription.
  const isDark = resolvedTheme === "dark";

  return (
    <Elements
      // Remount on theme flip, and on tier change so the amount stays correct.
      key={`${tier.id}-${isDark ? "dark" : "light"}`}
      stripe={stripePromise}
      options={{
        mode: "payment",
        amount: tier.priceInCents,
        currency: "usd",
        appearance: stripeAppearance(isDark),
        // The form's own labels and errors, in the language of the page: left
        // to "auto" Stripe follows the browser, which can disagree with the
        // language the reader picked here.
        locale: locale as StripeElementLocale,
      }}
    >
      <CheckoutForm
        kind={kind}
        tier={tier}
        saved={saved}
        onSuccess={onSuccess}
      />
    </Elements>
  );
}
