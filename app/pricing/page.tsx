"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  APP_NAME,
  ROUTES,
  BILLING_ENABLED,
  TOTAL_CHECKS_LABEL,
  API,
} from "@/lib/config/client-constants";
import Link from "next/link";
import { useAuth } from "@/components/providers/auth-provider";
import { PLANS as LIB_PLANS } from "@/lib/billing/catalog";
import { usePlanLimits, type AllPlanLimits } from "@/lib/hooks/use-plan-limits";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { PricingHero } from "@/components/pricing/pricing-hero";
import {
  PricingCards,
  type PlanSpec,
} from "@/components/pricing/pricing-cards";
import { PricingFeatures } from "@/components/pricing/pricing-features";
import { PricingFaq } from "@/components/pricing/pricing-faq";
import { PricingCta } from "@/components/pricing/pricing-cta";
import { ReferralEntryLine } from "@/components/referrals/referral-entry-line";
import { getTrialOffer } from "@/app/actions/trial";
import type { TrialOffer } from "@/lib/billing/trial-offer";
import { DEFAULT_PHONE_PLAN_ID } from "@/components/pricing/pricing-sections";
import { useFormatters } from "@/lib/i18n/hooks";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import type { Formatters } from "@/lib/i18n/format";
import { formatUsd } from "@/components/pricing/format-usd";
import { cadenceLabel, historyLabel } from "@/components/pricing/plan-words";
// Retention is a per-plan config value, and a deployment can still set it to -1
// (never delete). What the page says about history follows the value, never a
// number typed here (AUDIT-014#mkt-08).
import {
  EVERY_PLAN_KEEPS_HISTORY,
  WHAT_PAYING_BUYS_KEY,
} from "@/components/pricing/what-paying-buys";

// Generate pricing page plans from centralized config.

type Translate = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/** Spec-block value. -1 is the unlimited sentinel, 0 means the tier does not
 *  get the thing at all, which is a real answer in a comparison and not a
 *  reason to hide the row. Matches the `quota()` helper the comparison table
 *  below the cards uses, so a value never reads one way in the cards and
 *  another way in the table. The tone travels beside the words because the
 *  words change with the language and the highlighting must not. */
function spec(
  label: string,
  n: number,
  t: Translate,
  fmt: Formatters,
): PlanSpec {
  if (n === -1) return { label, value: t("unlimited"), tone: "unlimited" };
  if (n === 0) return { label, value: t("none"), tone: "none" };
  return { label, value: fmt.number(n) ?? String(n) };
}

// The `positioning` lines say who the tier is FOR, which is the one thing the
// numbers under them cannot say. Keyed by id with a fallback to the catalog
// copy so an added tier still renders something.
const POSITIONED_PLANS = ["free", "pro", "team", "business"];

// The three questions the billing-off page answers (pricing.offFaq).
const OFF_FAQ_IDS = ["free", "cost", "more"] as const;

// Everything that is identical on all four tiers, stated once here so the
// comparison table below can be nothing but differences. Rows whose cells were
// all ticks (AI chat, the REST API, the whole "Included on every plan"
// section) used to sit in that table saying nothing sixteen cells at a time;
// they are covered by this paragraph instead.
function universalCopy(t: Translate): string {
  return [
    t("universalEngine", { checks: TOTAL_CHECKS_LABEL }),
    t("universalFeatures"),
    t(EVERY_PLAN_KEEPS_HISTORY ? "universalHistory" : "universalSelfHost"),
    t("universalClose"),
  ].join(" ");
}

/**
 * The plan cards, built from `limits` rather than the catalog copy in
 * lib/billing/catalog.ts. Those are resolved from the admin-editable BILLING_*
 * settings the API enforces against (lib/hooks/use-plan-limits.ts), so a
 * deployment that raises a quota in /admin does not keep advertising the old
 * number, and the cards cannot disagree with the comparison table below them
 * on the same page (AUDIT-011#drift-10).
 */
function buildPlans(limits: AllPlanLimits, t: Translate, fmt: Formatters) {
  return LIB_PLANS.map((libPlan) => {
    const planLimits = limits[libPlan.id];

    return {
      id: libPlan.id,
      stripeId: libPlan.id === "free" ? null : libPlan.id,
      name: libPlan.name,
      positioning: POSITIONED_PLANS.includes(libPlan.id)
        ? t(`positioning.${libPlan.id}`)
        : libPlan.description,
      price: libPlan.priceInCents / 100,
      interval: "month" as const,
      monitoredSites: planLimits.scheduledScans,
      popular: libPlan.id === "pro",
      // The same five labels in the same order on every plan, led by the
      // number a buyer is really choosing between: how many sites are watched
      // and how often. Scans a day are an abuse limit, not a feature, so they
      // live in the table below and not here. Everything equal across tiers
      // moved to the strip under the rail.
      specs: [
        {
          label: t("specSites"),
          value: t("monitoredValue", {
            count: fmt.number(planLimits.scheduledScans) ?? "",
            cadence: cadenceLabel(planLimits.scheduleMinIntervalHours, t),
          }),
        },
        {
          label: t("specHistory"),
          value: historyLabel(planLimits.historyRetentionDays, t),
        },
        spec(t("specBrowser"), planLimits.browserbaseMinutesPerMonth, t, fmt),
        spec(t("specWebhooks"), planLimits.webhooks, t, fmt),
        // Seats only mean something on a team you own: joining someone
        // else's team counts against their plan, not yours.
        {
          label: t("specTeams"),
          value:
            planLimits.teams === 0
              ? t("teamsJoinOnly")
              : planLimits.teams === -1
                ? t("unlimited")
                : t("teamsValue", {
                    teams: fmt.number(planLimits.teams) ?? "",
                    seats:
                      planLimits.teamMembers === -1
                        ? t("unlimited")
                        : (fmt.number(planLimits.teamMembers) ?? ""),
                  }),
          tone: planLimits.teams === 0 ? ("none" as const) : undefined,
        },
      ],
    };
  });
}

export default function PricingPage() {
  const t = useTranslations("pricing");
  const fmt = useFormatters();
  const { planChangesEffectiveDate } = useClientConfig();
  const { me, isStaff } = useAuth();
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
  >(null);

  useEffect(() => {
    if (!needsInterval) return;
    let cancelled = false;
    fetch(API.BILLING)
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { subscription?: { priceInterval?: string | null } }) => {
        if (cancelled) return;
        const interval = data?.subscription?.priceInterval;
        // Anything other than a confirmed "year" stays null, which keeps the
        // old plan-id-only behaviour: never offer someone a switch to the
        // billing period they are already paying for.
        setCurrentInterval(
          interval === "year"
            ? "yearly"
            : interval === "month"
              ? "monthly"
              : null,
        );
      })
      .catch(() => {
        /* interval stays unknown, which falls back to the id-only check */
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
  const [trial, setTrial] = useState<TrialOffer | null>(null);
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
        <Button asChild size="lg" className="h-11 px-6 gap-2">
          {/* "Get Started" named no action, the same generic-SaaS copy
                already replaced in the landing nav and the pricing cards.
                This link goes to /signup, so say that. */}
          <Link href={isLoggedIn ? ROUTES.DASHBOARD : ROUTES.SIGNUP}>
            {isLoggedIn ? t("goToScanner") : t("createAccount")}
          </Link>
        </Button>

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
        isStaff={isStaff}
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
      <PricingCta isLoggedIn={isLoggedIn} />
    </PublicPageShell>
  );
}
