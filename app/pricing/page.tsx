"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  APP_NAME,
  ROUTES,
  BILLING_ENABLED,
  API,
} from "@/lib/config/client-constants";
import Link from "next/link";
import { isStaffRole } from "@/lib/auth/permissions-client";
import { usePlanLimits } from "@/lib/hooks/use-plan-limits";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { PricingHero } from "@/components/pricing/pricing-hero";
import { PricingCards } from "@/components/pricing/pricing-cards";
import { buildPlans, universalCopy } from "@/components/pricing/build-plans";
import { usePricingViewer } from "@/components/pricing/pricing-viewer";
import { useTrialOfferHint } from "@/components/pricing/trial-offer-hint";
import { PricingFeatures } from "@/components/pricing/pricing-features";
import { PricingFaq } from "@/components/pricing/pricing-faq";
import { PricingCta } from "@/components/pricing/pricing-cta";
import { ReferralEntryLine } from "@/components/referrals/referral-entry-line";
import { getTrialOffer } from "@/app/actions/trial";
import type { TrialOffer } from "@/lib/billing/trial-offer";
import { DEFAULT_PHONE_PLAN_ID } from "@/components/pricing/pricing-sections";
import { useFormatters } from "@/lib/i18n/hooks";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { formatUsd } from "@/components/pricing/format-usd";
import { WHAT_PAYING_BUYS_KEY } from "@/components/pricing/what-paying-buys";

// The three questions the billing-off page answers (pricing.offFaq).
const OFF_FAQ_IDS = ["free", "cost", "more"] as const;

export default function PricingPage() {
  const t = useTranslations("pricing");
  const fmt = useFormatters();
  const { planChangesEffectiveDate } = useClientConfig();
  const { me, pending, seededInterval } = usePricingViewer();
  const [billing, setBilling] = useState<"monthly" | "yearly">("monthly");
  // The plan a phone shows, in the rail and in the line-by-line list. Starts
  // on the popular one; from sm up every plan is on screen and this is unused.
  const [selectedPlanId, setSelectedPlanId] = useState(DEFAULT_PHONE_PLAN_ID);
  const PLANS = buildPlans(usePlanLimits(), t, fmt);
  const buys = t(WHAT_PAYING_BUYS_KEY);
  const money = (amount: number) => formatUsd(fmt, amount);

  const currentPlan = me?.plan || "free";
  const isGifted = !!me?.giftedSubscription;
  const isLoggedIn = !!me?.userId;

  // /auth/me carries the plan id but not the billing interval, and the plan id
  // alone cannot tell a monthly subscriber apart from a yearly one. Without it
  // the yearly toggle rendered a disabled "Current Plan" for a monthly
  // subscriber, so the annual price had no entry point anywhere in the product.
  // Only paying, non-gifted accounts need the extra request (the billing
  // endpoint only reaches Stripe when there is a subscription to read).
  const needsInterval = isLoggedIn && currentPlan !== "free" && !isGifted;
  const [currentInterval, setCurrentInterval] = useState<
    "monthly" | "yearly" | null
  >(seededInterval);

  useEffect(() => {
    if (!needsInterval) return;
    let cancelled = false;
    fetch(API.BILLING)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { subscription?: { priceInterval?: string | null } }) => {
        if (cancelled) return;
        const interval = data?.subscription?.priceInterval;
        // Only a confirmed period replaces what the server already said, and
        // an unknown one keeps the plan-id-only behaviour: never offer someone
        // a switch to the billing period they are already paying for.
        if (interval === "year") setCurrentInterval("yearly");
        else if (interval === "month") setCurrentInterval("monthly");
      })
      .catch(() => {
        /* keep what the server said */
      });
    return () => {
      cancelled = true;
      // The interval belonged to the account that needed it. Clearing it on
      // the way out is what leaves it unknown once needsInterval turns false.
      setCurrentInterval(null);
    };
  }, [needsInterval]);

  // Asked of the server, never worked out here: who is eligible is a
  // database question (an earlier trial, an earlier payment, a gift). Any
  // failure leaves it null, which is the ordinary Subscribe buttons.
  // Seeded by the server (app/pricing/layout.tsx), so the trial lines are in
  // the first paint instead of pushing the cards down when the answer lands.
  const [trial, setTrial] = useState<TrialOffer | null>(useTrialOfferHint());
  useEffect(() => {
    if (!BILLING_ENABLED) return;
    let cancelled = false;
    getTrialOffer()
      .then((offer) => {
        if (!cancelled) setTrial(offer);
      })
      .catch(() => {
        /* no trial copy */
      });
    return () => {
      cancelled = true;
    };
  }, [isLoggedIn]);

  if (!BILLING_ENABLED) {
    return (
      <PublicPageShell maxWidth="max-w-3xl" padding="py-8 sm:py-24">
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
          {t("offTitle")}
        </h1>
        <p className="text-muted-foreground leading-relaxed mb-4">
          {t("offBody", { app: APP_NAME })}
        </p>
        <p className="text-muted-foreground leading-relaxed mb-8">
          {t.rich("offSwitch", {
            code: (chunks) => (
              <code className="font-mono text-xs px-1.5 py-0.5 rounded-md bg-muted border border-border text-foreground">
                {chunks}
              </code>
            ),
          })}
        </p>
        {pending ? (
          <SkeletonBlock width={176} height={44} />
        ) : (
          <Button asChild size="lg" className="h-11 px-6 gap-2">
            {/* "Get Started" named no action, the same generic-SaaS copy
                already replaced in the landing nav and the pricing cards.
                This link goes to /signup, so say that. */}
            <Link href={isLoggedIn ? ROUTES.DASHBOARD : ROUTES.SIGNUP}>
              {isLoggedIn ? t("goToScanner") : t("createAccount")}
            </Link>
          </Button>
        )}

        <section className="mt-16 pt-10 border-t border-border/50">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3 text-balance">
            {t("offPricedTitle", { app: APP_NAME })}
          </h2>
          <p className="text-muted-foreground leading-relaxed mb-6 max-w-2xl">
            {t("offPricedBody", { app: APP_NAME, buys })}
          </p>
          <ul className="divide-y divide-border/50 border-y border-border/50 mb-10">
            {PLANS.map((plan) => (
              <li
                key={plan.id}
                className="flex items-baseline justify-between gap-4 py-3"
              >
                <span className="font-medium text-foreground">{plan.name}</span>
                <span className="text-sm text-muted-foreground tabular-nums text-right">
                  {t("offPlanLine", {
                    price:
                      plan.price === 0
                        ? t("free")
                        : t("perMonth", { price: money(plan.price) }),
                    sites: t("monitoredSitesUnit", {
                      count: plan.monitoredSites,
                    }),
                  })}
                </span>
              </li>
            ))}
          </ul>

          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-6 text-balance">
            {t("offFaqTitle")}
          </h2>
          <dl className="divide-y divide-border/50 border-t border-border/50">
            {OFF_FAQ_IDS.map((id) => (
              <div key={id} className="py-6">
                <dt className="font-medium text-foreground mb-2 text-balance">
                  {t(`offFaq.${id}.q`, { app: APP_NAME })}
                </dt>
                <dd className="text-sm text-muted-foreground leading-relaxed">
                  {t(`offFaq.${id}.a`, { buys })}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      </PublicPageShell>
    );
  }

  return (
    <PublicPageShell fullBleed>
      <PricingHero billing={billing} onBillingChange={setBilling} />

      <PricingCards
        plans={PLANS}
        billing={billing}
        currentPlan={currentPlan}
        currentInterval={currentInterval}
        isGifted={isGifted}
        isLoggedIn={isLoggedIn}
        isStaff={isStaffRole(me?.role ?? null)}
        pending={pending}
        universal={universalCopy(t)}
        selectedPlanId={selectedPlanId}
        onSelectPlan={setSelectedPlanId}
        trial={trial?.eligible ? trial : null}
        changesEffectiveDate={planChangesEffectiveDate}
      />

      {isLoggedIn && (
        <div className="mx-auto max-w-6xl px-4 sm:px-6">
          <ReferralEntryLine variant="pricing" className="py-5" />
        </div>
      )}

      <PricingFeatures
        selectedPlanId={selectedPlanId}
        onSelectPlan={setSelectedPlanId}
      />
      <PricingFaq trialDays={trial?.days} />
      <PricingCta isLoggedIn={isLoggedIn} pending={pending} />
    </PublicPageShell>
  );
}
