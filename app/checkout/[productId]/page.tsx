"use client";

import { useEffect, useState, use } from "react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  PLANS,
  PRODUCTS,
  getPlanFromProductId,
  shortPlanName,
} from "@/lib/billing/catalog";
import { usePlanLimits } from "@/lib/hooks/use-plan-limits";
import { ACTIVE_SUBSCRIPTION_STATUSES } from "@/lib/billing/subscription-status";
import { isStaffRole } from "@/lib/auth/permissions-client";
import Link from "next/link";
import {
  API,
  ROUTES,
  BILLING_ENABLED,
  APP_NAME,
} from "@/lib/config/client-constants";
import { StripeCheckout } from "@/components/billing/stripe-checkout";
// The credit checkouts print $10, not $10.00; so does this one now.
import { formatUsd } from "@/components/billing/credit-kinds";
import { useFormatters } from "@/lib/i18n/hooks";
import { CheckoutShell } from "@/components/billing/checkout-shell";
import { PaymentFormSkeleton } from "@/components/billing/checkout-status";
import { CheckoutMessage } from "@/components/billing/checkout-message";
import { previewReferralDiscount } from "@/app/actions/stripe";
import { getTrialOffer } from "@/app/actions/trial";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  TrialCheckout,
  TrialSummary,
  type TrialRefusalReason,
} from "@/components/billing/trial-checkout";

export default function CheckoutPage({
  params,
}: {
  params: Promise<{ productId: string }>;
}) {
  const { productId } = use(params);
  const t = useTranslations("billing");
  const fmt = useFormatters();
  const price = (cents: number) => formatUsd(cents, fmt);
  const router = useRouter();
  const [loading, setLoading] = useState(true);
  const [hasActiveSubscription, setHasActiveSubscription] = useState(false);
  const [isStaffAccount, setIsStaffAccount] = useState(false);
  const [checkoutComplete, setCheckoutComplete] = useState(false);
  const [discountCents, setDiscountCents] = useState(0);
  // What the server offers this visitor, asked rather than worked out here.
  // A refusal at the card step clears the offer and keeps its reason, which
  // turns the page into the ordinary paid checkout with the reason above it.
  const [trialDays, setTrialDays] = useState<number | null>(null);
  const [trialRefusal, setTrialRefusal] = useState<TrialRefusalReason | null>(
    null,
  );
  const [trialStarted, setTrialStarted] = useState(false);

  const product = PRODUCTS.find((p) => p.id === productId);
  const planId = product ? getPlanFromProductId(product.id) : null;
  const plan = planId ? PLANS.find((p) => p.id === planId) : null;
  // The scan-a-day figure quoted on this page is the number the buyer is about
  // to pay for, so it is read from the settings the API enforces rather than
  // from the catalog copy compiled into the bundle (AUDIT-011#drift-10).
  const planLimits = usePlanLimits();
  const dailyScans = planId
    ? planLimits[planId].dailyScans
    : (plan?.limits.dailyScans ?? 0);

  // billing: PLANS is already ordered lowest-to-highest tier (free, core,
  // pro, elite) -- see components/pricing/pricing-cards.tsx's identical
  // comment. Staff (lib/billing/staff-plan.ts) already hold a real,
  // granted pro_supporter floor and cannot self-downgrade below it by
  // checking out for a cheaper plan, but CAN pay for Elite on top of it.
  const proSupporterRank = PLANS.findIndex((p) => p.id === "pro_supporter");
  const isBelowStaffFloor =
    planId != null &&
    PLANS.findIndex((p) => p.id === planId) < proSupporterRank;

  const monthlyPrice = product ? product.priceInCents / 100 : 0;
  const isYearly = product?.interval === "year";
  const effectiveMonthly = isYearly ? monthlyPrice / 12 : monthlyPrice;
  // The yearly discount is whatever the catalog's yearly price works out to,
  // so the percentage in the copy cannot drift from the amount charged.
  const yearlyDiscount =
    isYearly && plan ? 1 - monthlyPrice / (plan.priceInCents / 100) / 12 : 0;
  const planNameOf = (id: string) => PLANS.find((p) => p.id === id)?.name ?? id;
  // The server only ever offers a referral discount on a new subscription, so
  // it never applies to the switch panel an active subscriber sees.
  const referralCents = hasActiveSubscription ? 0 : discountCents;
  const firstChargeCents = product
    ? Math.max(0, product.priceInCents - referralCents)
    : 0;
  // Staff hold a plan floor and a live subscription is switched, never trialled.
  const trialMode =
    trialDays !== null && !hasActiveSubscription && !isStaffAccount;
  // In a trial nothing is taken today: the discount lands on the first paid
  // invoice, which is the one after the trial.
  const dueTodayCents = trialMode ? 0 : firstChargeCents;

  useEffect(() => {
    // An unknown productId is knowable synchronously from PRODUCTS -- the
    // `!product || !plan` check below already renders for it, so there's
    // nothing for this effect to do (and no session to check) in that case.
    if (!product) return;

    async function checkAuth() {
      try {
        // Asked alongside the session, so the form mounts once with the
        // amount the first invoice will actually be. Any failure is no
        // discount, which is also what the server would charge.
        const [meRes, referral, offer] = await Promise.all([
          fetch(API.AUTH.ME),
          previewReferralDiscount(productId).catch(() => null),
          getTrialOffer().catch(() => null),
        ]);
        setDiscountCents(referral?.discountCents ?? 0);
        setTrialDays(offer?.eligible ? offer.days : null);
        if (!meRes.ok) {
          router.push(`${ROUTES.LOGIN}?redirect=/checkout/${productId}`);
          return;
        }
        const meData = await meRes.json();
        // billing: this read `meData.data?.subscriptionStatus`, but
        // ApiResponse.success() returns the payload FLAT (lib/api/api-utils.ts:15
        // is `NextResponse.json(data)`, with no envelope), so `.data` was always
        // undefined and this always evaluated false. Every existing subscriber
        // was therefore shown the new-subscription flow instead of the upgrade
        // one, on the checkout page.
        setHasActiveSubscription(
          ACTIVE_SUBSCRIPTION_STATUSES.includes(meData?.subscriptionStatus),
        );
        // Same flat-response bug as subscriptionStatus above: staff were never
        // detected here, so the staff-account branch was unreachable.
        setIsStaffAccount(isStaffRole(meData?.role));
      } catch {
        router.push(`${ROUTES.LOGIN}?redirect=/checkout/${productId}`);
      } finally {
        setLoading(false);
      }
    }

    checkAuth();
  }, [productId, product, router]);

  if (!BILLING_ENABLED) {
    return (
      <CheckoutMessage
        title={t("checkout.nothingToPay")}
        description={t("checkout.billingOff", { app: APP_NAME })}
        action={
          <Button size="lg" className="h-11 px-6 gap-2" asChild>
            <Link href={ROUTES.DASHBOARD}>{t("goToScanner")}</Link>
          </Button>
        }
      />
    );
  }

  if (isStaffAccount && isBelowStaffFloor) {
    return (
      <CheckoutMessage
        title={t("checkout.nothingToPay")}
        description={t("checkout.staffFloor", {
          pro: planNameOf("pro_supporter"),
          elite: planNameOf("elite_supporter"),
        })}
        action={
          <Button size="lg" className="h-11 px-6 gap-2" asChild>
            <Link href={ROUTES.PRICING}>{t("viewPlans")}</Link>
          </Button>
        }
      />
    );
  }

  if (!product || !plan) {
    return (
      <CheckoutMessage
        title={t("checkout.unknownTitle")}
        description={t("checkout.unknownBody")}
        action={
          <Button size="lg" className="h-11 px-6 gap-2" asChild>
            <Link href={ROUTES.PRICING}>{t("viewPlans")}</Link>
          </Button>
        }
      />
    );
  }

  if (trialStarted && trialDays !== null) {
    return (
      <CheckoutMessage
        tone="success"
        title={t("trial.startedTitle")}
        description={t("trial.startedBody", {
          plan: plan.name,
          days: trialDays,
        })}
        action={
          <Button size="lg" className="h-11 px-6 gap-2" asChild>
            <Link href={ROUTES.DASHBOARD}>{t("startScanning")}</Link>
          </Button>
        }
      />
    );
  }

  if (checkoutComplete) {
    return (
      <CheckoutMessage
        tone="success"
        title={t("subscription.verifiedTitle")}
        description={t.rich("subscription.verifiedBody", {
          plan: plan.name,
          strong: (chunks) => (
            <span className="font-medium text-foreground">{chunks}</span>
          ),
        })}
        action={
          <Button size="lg" className="h-11 px-6 gap-2" asChild>
            <Link href={ROUTES.DASHBOARD}>{t("startScanning")}</Link>
          </Button>
        }
      />
    );
  }

  // Everything below except the payment form is derived synchronously from
  // PRODUCTS and PLANS, so none of it waits on anything: the heading, the
  // order summary and the feature list are correct on the first frame. The
  // auth request only decides whether Stripe is asked to start a subscription
  // or an upgrade, so it is the payment column alone that holds a placeholder,
  // and it holds the same PaymentFormSkeleton the Stripe form shows before it
  // mounts. The page used to hand its entire body to CheckoutSkeleton while
  // that one request was in flight, which spent the round trip drawing grey
  // boxes over prices it already had.
  return (
    <CheckoutShell>
      <div
        className="grid grid-cols-1 md:grid-cols-2 gap-8 md:gap-x-12 md:items-start"
        /* The one md: breakpoint left on these pages, deliberately: every
             other one moved to sm: to match the rest of app/, but this is the
             split that gives the Stripe payment form its own column, and at
             640px that column would be about 270px wide. Wide enough to
             render the card fields, not wide enough to fill them in. */
      >
        {/* The heading is its own full-width grid row, so both panels below
              start on the same grid line whatever the heading wraps to. It
              used to live inside the left column with a hardcoded
              md:pt-[120px] pushing the right one down to match, which only
              lined up at the exact width where the heading happened to be
              120px tall. */}
        <div data-skeleton-section="heading" className="md:col-span-2">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
            {trialMode
              ? t("trial.heading", { days: trialDays })
              : isYearly
                ? t("checkout.headingYearly")
                : t("checkout.headingNew")}
          </h1>
          <p className="text-muted-foreground">
            {t("checkout.lead", { product: product.name, count: dailyScans })}
          </p>
        </div>

        {/* Left column - order summary */}
        <div>
          <div className="sticky top-24">
            {/* Order Summary */}
            <div
              data-skeleton-section="summary"
              className="relative overflow-hidden rounded-xl border border-border bg-card p-5"
            >
              {/* Not dead code and not a token bypass to remove: badge.color
                    is real catalog data (lib/billing/catalog.ts gives core,
                    pro and elite their own value) and it is the SAME per-plan
                    accent the profile, admin and shared-report pages paint, so
                    a plan reads as one colour everywhere. Only the free plan
                    has no badge, and the free plan is never checked out, which
                    is what makes the fallback look unreachable. A class cannot
                    express a value that comes from data. */}
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-1"
                style={{
                  backgroundColor: plan.badge?.color || "hsl(var(--primary))",
                }}
              />
              {/* One pl-3 around the whole card, not just its header: the
                    indent that clears the accent edge used to wrap the plan
                    name only, so the name sat 12px to the right of the price
                    rows under it and nothing in the panel shared a left edge. */}
              <div className="pl-3">
                <div className="flex items-baseline justify-between gap-3">
                  <p className="font-semibold text-lg">{product.name}</p>
                  <p className="text-sm font-medium tabular-nums text-muted-foreground">
                    {t("checkout.scansPerDay", { count: dailyScans })}
                  </p>
                </div>
                <p className="text-sm text-muted-foreground mt-0.5">
                  {product.description}
                </p>

                <Separator className="my-4" />

                <div className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">
                      {isYearly
                        ? t("checkout.yearlySubscription")
                        : t("checkout.monthlySubscription")}
                    </span>
                    <span className="font-medium">
                      {t(isYearly ? "checkout.perYear" : "checkout.perMonth", {
                        price: price(Math.round(monthlyPrice * 100)),
                      })}
                    </span>
                  </div>
                  {isYearly && (
                    <div className="flex justify-between text-[hsl(var(--success))]">
                      <span>
                        {t("checkout.discount", {
                          percent: fmt.percent(yearlyDiscount) ?? "",
                        })}
                      </span>
                      <span>{t("checkout.discountIncluded")}</span>
                    </div>
                  )}
                  {referralCents > 0 && (
                    <div className="flex justify-between gap-3 text-[hsl(var(--success))]">
                      <span>
                        {trialMode
                          ? t("trial.referralDiscount")
                          : t("checkout.referralDiscount")}
                      </span>
                      <span className="font-medium tabular-nums">
                        {t("checkout.referralDiscountAmount", {
                          price: price(referralCents),
                        })}
                      </span>
                    </div>
                  )}
                </div>

                <Separator className="my-4" />

                <div className="flex justify-between items-center">
                  <span className="font-semibold">{t("totalToday")}</span>
                  <div className="text-right">
                    <span className="text-2xl font-semibold tabular-nums">
                      {price(dueTodayCents)}
                    </span>
                    <p className="text-xs text-muted-foreground">
                      {isYearly
                        ? t("checkout.effectiveMonthly", {
                            price: price(Math.round(effectiveMonthly * 100)),
                          })
                        : t("checkout.billedMonthly")}
                    </p>
                  </div>
                </div>
                {trialMode ? (
                  <TrialSummary
                    days={trialDays}
                    planName={shortPlanName(planNameOf(planId!))}
                    interval={product.interval}
                    firstChargeCents={firstChargeCents}
                    className="text-xs text-muted-foreground mt-3"
                  />
                ) : (
                  <p className="text-xs text-muted-foreground mt-3">
                    {t(
                      isYearly
                        ? "checkout.renewsYearly"
                        : "checkout.renewsMonthly",
                      {
                        price: price(Math.round(monthlyPrice * 100)),
                      },
                    )}
                  </p>
                )}
              </div>
            </div>

            {/* Supporting, not equal. This used to be a second
                  `rounded-xl border bg-card p-5` panel stacked under the order
                  summary, so the thing being bought and the footnote about it
                  carried identical weight. It is now a plain list on the page:
                  no border, no surface, and no column of six identical check
                  glyphs, which carried no information the sentence beside them
                  did not. The trailing "N scans per day" row is gone as well;
                  the summary states that number four lines above. */}
            <div data-skeleton-section="included" className="mt-6">
              <h2 className="text-sm font-medium text-foreground mb-2">
                {t("checkout.whatsIncluded")}
              </h2>
              <ul className="list-disc pl-4 space-y-1.5 text-sm text-muted-foreground marker:text-muted-foreground/50">
                {plan.features.slice(0, 5).map((feature, i) => (
                  <li key={i} className="leading-relaxed">
                    {feature}
                  </li>
                ))}
              </ul>
            </div>

            <p className="text-xs text-muted-foreground mt-6">
              {t("checkout.cancelNote")}
            </p>
          </div>
        </div>

        {/* Right column - payment form */}
        <div>
          <div className="sticky top-24">
            <div
              data-skeleton-section="payment"
              className="rounded-xl border border-border bg-card p-6"
            >
              <h2 className="text-base font-semibold mb-5">
                {t("paymentDetails")}
              </h2>
              {/* hasActiveSubscription is what the auth request is for, and
                    it decides whether Stripe opens a new subscription or an
                    upgrade, so the form cannot be mounted before it lands.
                    PaymentFormSkeleton is what StripeCheckout itself renders
                    while it waits for the theme, so the wait is one shape
                    from here to the real card fields. */}
              {trialRefusal && !trialMode && !hasActiveSubscription && (
                <InlineAlert tone="warning" className="mb-5">
                  {t("trial.refusedPaid", {
                    reason: t(`trial.refused.${trialRefusal}`),
                  })}
                </InlineAlert>
              )}
              {loading ? (
                <PaymentFormSkeleton />
              ) : trialMode ? (
                <TrialCheckout
                  productId={productId}
                  days={trialDays}
                  onStarted={() => setTrialStarted(true)}
                  onRefused={(reason) => {
                    setTrialRefusal(reason);
                    setTrialDays(null);
                  }}
                />
              ) : (
                <StripeCheckout
                  productId={productId}
                  planName={plan.name}
                  amountCents={dueTodayCents}
                  hasActiveSubscription={hasActiveSubscription}
                  onSuccess={() => setCheckoutComplete(true)}
                />
              )}
            </div>

            <p className="text-center text-xs text-muted-foreground mt-4">
              {t.rich("checkout.agree", {
                terms: (chunks) => (
                  <Link
                    href="/legal/terms"
                    className="underline hover:text-foreground"
                  >
                    {chunks}
                  </Link>
                ),
                privacy: (chunks) => (
                  <Link
                    href="/legal/privacy"
                    className="underline hover:text-foreground"
                  >
                    {chunks}
                  </Link>
                ),
              })}
            </p>
          </div>
        </div>
      </div>
    </CheckoutShell>
  );
}
