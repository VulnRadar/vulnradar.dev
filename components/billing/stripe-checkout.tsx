"use client";

import { useCallback, useState } from "react";
import { Elements, PaymentElement } from "@stripe/react-stripe-js";
import { loadStripe, type StripeElementLocale } from "@stripe/stripe-js";
import { Loader2 } from "lucide-react";
import { useTheme } from "next-themes";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import Link from "next/link";
import { ROUTES } from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import { createSubscription, confirmSubscription } from "@/app/actions/stripe";
import { getPlanById } from "@/lib/billing/catalog";
import { CHECKOUT_CONFIRM_BACKOFF_MS } from "./checkout-confirm";
import { usePaymentSubmit } from "./use-payment-submit";
import {
  CheckoutStatus,
  PaymentFormSkeleton,
  stripeAppearance,
} from "./checkout-status";
import { DiscordRoleOffer } from "./discord-role-offer";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  BillingAddressElement,
  useSavedBilling,
  type SavedBilling,
} from "./billing-address";

const stripePromise = loadStripe(
  process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!,
);

type ConfirmStatus = "idle" | "confirming" | "verified" | "pending";

/**
 * Confirms a subscription directly against Stripe via the confirmSubscription
 * server action -- never against our own (possibly stale) DB, and never
 * dependent on the Stripe webhook having reached this server. Retries a
 * handful of times in case an async payment method hasn't fully settled the
 * instant stripe.confirmPayment() returns, and never lies about success on
 * timeout: a genuinely unresolved confirmation lands on "pending", not a
 * fake checkmark.
 */
function useConfirmSubscription(onSuccess?: () => void) {
  const [status, setStatus] = useState<ConfirmStatus>("idle");
  const [resolvedPlan, setResolvedPlan] = useState<string | null>(null);

  const run = useCallback(
    async (subscriptionId: string) => {
      setStatus("confirming");
      const delays = CHECKOUT_CONFIRM_BACKOFF_MS;
      for (let attempt = 0; attempt <= delays.length; attempt++) {
        try {
          const result = await confirmSubscription(subscriptionId);
          if (result.active) {
            setResolvedPlan(result.plan);
            setStatus("verified");
            onSuccess?.();
            return;
          }
        } catch {
          // Transient error (network blip, Stripe API hiccup) -- fall
          // through to the retry/backoff below instead of giving up.
        }
        if (attempt < delays.length) {
          await new Promise<void>((r) => setTimeout(r, delays[attempt]));
        }
      }
      setStatus("pending");
    },
    [onSuccess],
  );

  // For a change with no Stripe payment to confirm (a staff DB-only plan
  // change): the plan is already written server-side, so just show success.
  const markVerified = useCallback(
    (plan: string) => {
      setResolvedPlan(plan);
      setStatus("verified");
      onSuccess?.();
    },
    [onSuccess],
  );

  return { status, resolvedPlan, run, markVerified };
}

// The escape hatch used to call onSuccess(), which swapped this screen for
// "You are subscribed" without going anywhere: the user was told the
// subscription had confirmed while it was in fact still retrying, and was left
// sitting on the checkout route. It navigates for real now, the same way the
// three credit purchase screens do.
function ConfirmingStatus() {
  const t = useTranslations("billing");
  return (
    <CheckoutStatus
      tone="progress"
      title={t("subscription.confirmingTitle")}
      description={t("confirmingBody")}
      action={
        <Button
          variant="ghost"
          size="sm"
          asChild
          className="text-muted-foreground hover:text-foreground"
        >
          <Link href={ROUTES.DASHBOARD}>
            {t("subscription.goToDashboardNow")}
          </Link>
        </Button>
      }
    />
  );
}

function VerifiedStatus({ plan }: { plan: string }) {
  const t = useTranslations("billing");
  const planName = getPlanById(plan)?.name;
  return (
    <CheckoutStatus
      tone="success"
      title={t("subscription.verifiedTitle")}
      description={
        planName
          ? t.rich("subscription.verifiedBody", {
              plan: planName,
              strong: (chunks) => (
                <span className="font-medium text-foreground">{chunks}</span>
              ),
            })
          : // Never the raw plan id: a slug on a success screen reads as broken.
            t("subscription.verifiedBodyNoPlan")
      }
      action={
        <Button size="lg" className="h-11 px-6 gap-2" asChild>
          <Link href={ROUTES.DASHBOARD}>{t("startScanning")}</Link>
        </Button>
      }
    >
      <DiscordRoleOffer />
    </CheckoutStatus>
  );
}

function PendingStatus() {
  const t = useTranslations("billing");
  return (
    <CheckoutStatus
      tone="warning"
      title={t("stillConfirming")}
      description={t("subscription.pendingBody")}
      action={
        <Button size="lg" className="h-11 px-6 gap-2" variant="outline" asChild>
          <Link href={ROUTES.DASHBOARD}>{t("goToDashboard")}</Link>
        </Button>
      }
    />
  );
}

function CheckoutForm({
  productId,
  saved,
  onSuccess,
}: {
  productId: string;
  saved: SavedBilling;
  onSuccess?: () => void;
}) {
  const t = useTranslations("billing");
  const { isStaff } = useAuth();
  const {
    ready,
    isProcessing,
    error,
    fail,
    begin,
    validateCard,
    readBillingAddress,
    confirm,
  } = usePaymentSubmit();
  const { status, resolvedPlan, run, markVerified } =
    useConfirmSubscription(onSuccess);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!begin()) return;

    // Validate the card BEFORE anything exists on Stripe's side, the way
    // credit-checkout.tsx does: creating the subscription first meant every
    // mistyped card number left an orphan incomplete subscription behind.
    //
    // Staff are the one exception, and the reason the old order existed: a
    // staff account changing to a plan at or below its free floor resolves to
    // "db_updated", a DB-only change with no payment, so it must not be
    // blocked by an empty card form it never needs to fill in. Its card is
    // validated below instead, on the branch that actually charges, and its
    // address is sent only if it happens to be complete.
    const billing = isStaff ? await readBillingAddress() : await validateCard();
    if (!isStaff && !billing) return;

    let subscription: Awaited<ReturnType<typeof createSubscription>>;
    try {
      subscription = await createSubscription(productId, billing);
    } catch {
      // Not the server's sentence: it is English.
      fail(t("errors.startFailed"));
      return;
    }

    if (subscription.kind === "address_required") {
      // Only a staff account gets here, having skipped the check above; this
      // shows Stripe's own word on which field is missing.
      if (await validateCard()) fail(t("errors.startFailed"));
      return;
    }

    if (subscription.kind === "db_updated") {
      // Staff floor change: plan already written server-side, nothing to charge.
      markVerified(subscription.plan);
      return;
    }

    if (subscription.kind === "upgrade_unpaid") {
      fail(t("subscription.upgradeUnpaid"));
      return;
    }

    if (subscription.kind === "switched") {
      // Became an in-place plan switch between page load and submit (the
      // account picked up an active subscription in the meantime) --
      // proration bills the existing payment method automatically, no
      // card confirmation needed.
      await run(subscription.subscriptionId);
      return;
    }

    // "new": a real purchase. Everyone but staff already validated above; a
    // staff account that turned out to be making a real payment validates now.
    if (isStaff && !(await validateCard())) return;

    const paid = await confirm(
      subscription.clientSecret,
      "/checkout/success?kind=subscription",
      t("subscription.notCompleted"),
    );
    if (paid) await run(subscription.subscriptionId);
  };

  if (status === "verified") return <VerifiedStatus plan={resolvedPlan!} />;
  if (status === "confirming") {
    return <ConfirmingStatus />;
  }
  if (status === "pending") return <PendingStatus />;

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <PaymentElement
        options={{
          layout: "tabs",
        }}
      />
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
          t("subscription.subscribe")
        )}
      </Button>
    </form>
  );
}

/** Shown instead of the card form when the account already has an active
 * paid subscription -- switching plans reuses the existing payment method
 * via proration, so there's nothing for the customer to type in. */
function SwitchPlanPanel({
  productId,
  planName,
  onSuccess,
}: {
  productId: string;
  planName: string;
  onSuccess?: () => void;
}) {
  const t = useTranslations("billing");
  const [isProcessing, setIsProcessing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { status, resolvedPlan, run, markVerified } =
    useConfirmSubscription(onSuccess);

  const handleSwitch = async () => {
    setIsProcessing(true);
    setError(null);
    try {
      const result = await createSubscription(productId);
      if (result.kind === "db_updated") {
        // Staff DB-only plan change (no Stripe subscription to confirm).
        markVerified(result.plan);
        return;
      }
      if (result.kind === "upgrade_unpaid") {
        setError(t("subscription.upgradeUnpaid"));
        setIsProcessing(false);
        return;
      }
      if (result.kind === "address_required") {
        // The subscription lapsed since the page loaded, so this is a new
        // purchase now and needs the card form, which a reload shows.
        setError(t("subscription.switchFailed"));
        setIsProcessing(false);
        return;
      }
      await run(result.subscriptionId);
    } catch {
      // Not the server's sentence: it is English.
      setError(t("subscription.switchFailed"));
      setIsProcessing(false);
    }
  };

  if (status === "verified") return <VerifiedStatus plan={resolvedPlan!} />;
  if (status === "confirming") {
    return <ConfirmingStatus />;
  }
  if (status === "pending") return <PendingStatus />;

  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">
        {t("subscription.switchBody")}
      </p>
      {error && <InlineAlert tone="error">{error}</InlineAlert>}
      <Button
        onClick={handleSwitch}
        disabled={isProcessing}
        className="w-full h-11 gap-2"
        size="lg"
      >
        {isProcessing ? (
          <>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            {t("subscription.switching")}
          </>
        ) : (
          t("subscription.switchTo", { plan: planName })
        )}
      </Button>
    </div>
  );
}

export function StripeCheckout({
  productId,
  planName,
  amountCents,
  hasActiveSubscription,
  onSuccess,
}: {
  productId: string;
  planName: string;
  amountCents: number;
  hasActiveSubscription: boolean;
  onSuccess?: () => void;
}) {
  if (hasActiveSubscription) {
    return (
      <SwitchPlanPanel
        productId={productId}
        planName={planName}
        onSuccess={onSuccess}
      />
    );
  }
  return (
    <NewSubscriptionCheckout
      productId={productId}
      amountCents={amountCents}
      onSuccess={onSuccess}
    />
  );
}

function NewSubscriptionCheckout({
  productId,
  amountCents,
  onSuccess,
}: {
  productId: string;
  amountCents: number;
  onSuccess?: () => void;
}) {
  const { resolvedTheme } = useTheme();
  const locale = useLocale();
  const saved = useSavedBilling();

  // resolvedTheme is undefined until next-themes mounts client-side --
  // wait for it rather than flashing the wrong-themed Stripe form. The saved
  // address is waited for too: the Address Element reads it only on mount.
  if (resolvedTheme === undefined || saved === undefined) {
    return <PaymentFormSkeleton />;
  }

  // Stripe renders in an iframe, so it cannot inherit our CSS variables.
  // stripeAppearance() resolves them off the document root instead of keeping
  // a hand-written second palette here; see checkout-status.tsx for why.
  const isDark = resolvedTheme === "dark";
  const appearance = stripeAppearance(isDark);

  return (
    <Elements
      // Remount on theme flip so Stripe picks up the new appearance.
      key={isDark ? "dark" : "light"}
      stripe={stripePromise}
      options={{
        mode: "subscription",
        amount: amountCents,
        currency: "usd",
        appearance,
        // The form's own labels and errors, in the language of the page: left
        // to "auto" Stripe follows the browser, which can disagree with the
        // language the reader picked here.
        locale: locale as StripeElementLocale,
      }}
    >
      <CheckoutForm productId={productId} saved={saved} onSuccess={onSuccess} />
    </Elements>
  );
}
