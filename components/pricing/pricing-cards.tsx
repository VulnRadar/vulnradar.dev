"use client";

import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import { ROUTES } from "@/lib/config/client-constants";
import { withRedirect } from "@/components/auth/redirect-target";
import Link from "next/link";
import { PRICING_RAIL_SECTION } from "./pricing-sections";
import { PlanSwitcher } from "./plan-switcher";
import { formatUsd } from "./format-usd";

/** One row of the spec block. Every plan carries the SAME labels in the SAME
 *  order, which is the whole point: the reader compares across a row instead
 *  of reading four unrelated lists. */
export interface PlanSpec {
  label: string;
  value: string;
  /** Which highlight the value takes. The words differ per language, so the
   *  tone is carried here rather than recovered by comparing the text. */
  tone?: "unlimited" | "none";
}

export interface Plan {
  id: string;
  stripeId: string | null;
  name: string;
  /** Who the tier is for. Deliberately NOT the quota, which has its own row. */
  positioning: string;
  price: number;
  interval: "month";
  /** Sites the plan can have monitored (scheduled scans). */
  monitoredSites: number;
  popular: boolean;
  specs: PlanSpec[];
}

interface PricingCardsProps {
  plans: Plan[];
  billing: "monthly" | "yearly";
  currentPlan: string;
  /** The interval the signed-in account is actually billed on, or null when it
   *  is not known (free, gifted, staff floor, or the lookup failed). */
  currentInterval?: "monthly" | "yearly" | null;
  isGifted: boolean;
  isLoggedIn: boolean;
  isStaff: boolean;
  /** Nobody knows yet who is looking, so no button is drawn for them. */
  pending?: boolean;
  /** What is true on every tier, as one sentence. It belongs under the whole
   *  rail rather than being repeated inside all four columns. */
  universal: string;
  /** The plan a phone shows. From sm up every plan is on screen and this only
   *  decides which one the phone switcher starts on. */
  selectedPlanId: string;
  onSelectPlan: (planId: string) => void;
  /** The trial on offer, from the server: null when trials are off or this
   *  member is not eligible. Never worked out here. */
  trial?: { days: number } | null;
  /** BILLING_PLAN_CHANGES_EFFECTIVE_DATE, YYYY-MM-DD. */
  changesEffectiveDate: string;
}

/**
 * Four plans as ONE panel of aligned columns, not four bordered cards.
 *
 * The cards this replaces were the exact shape STYLE.md tells us to avoid:
 * four identical boxes, each with its own ragged tick list of a different
 * length, so the columns ended up different heights with nothing lining up
 * and the differences between tiers unfindable. The free column also said
 * "25 scans a day" three times (subtitle, first bullet, second bullet).
 *
 * A pricing table exists so someone can find the DIFFERENCES, and the
 * differences here are purely quantitative: the detection engine is identical
 * on every plan, which is the page's own headline claim. So the layout says
 * that too. Each column carries the same five labelled rows in the same
 * order, right-aligned and tabular, and everything true on every tier moved
 * out to the strip along the bottom. Subgrid keeps the price, the positioning
 * line, the button and the spec block on shared baselines even when one
 * column has an extra line (the annual "billed annually" note, a two-line
 * positioning sentence), which is what makes reading across a row work.
 */
export function PricingCards({
  plans,
  billing,
  currentPlan,
  currentInterval = null,
  isGifted,
  isLoggedIn,
  isStaff,
  pending = false,
  universal,
  selectedPlanId,
  onSelectPlan,
  trial = null,
  changesEffectiveDate,
}: PricingCardsProps) {
  const t = useTranslations("pricing");
  const fmt = useFormatters();
  // A bare YYYY-MM-DD is midnight UTC: print it in UTC or it reads a day early
  // west of Greenwich.
  const changesDate = useFormatters({ timeZone: "UTC" }).longDate(
    changesEffectiveDate,
  );
  const isYearly = billing === "yearly";
  const getPrice = (basePrice: number) => {
    if (basePrice === 0) return 0;
    return billing === "yearly" ? basePrice * 10 : basePrice;
  };

  const getStripeProductId = (planId: string) =>
    `${planId}_${billing === "yearly" ? "yearly" : "monthly"}`;

  // Plans are already ordered lowest-to-highest tier (free, pro, team,
  // business), so a plan's index in this list doubles as its tier rank.
  const planRank = new Map(plans.map((p, i) => [p.id, i]));
  const currentRank = planRank.get(currentPlan) ?? 0;
  // billing: staff (lib/billing/staff-plan.ts) already hold a real, granted
  // floor (Pro, or Business for a super admin) and cannot self-downgrade below
  // it, but CAN pay for a plan above it -- so the "already included" block
  // below only applies to paid plans ranked below the plan they are on.
  const staffFloorRank = isStaff ? currentRank : 0;

  return (
    <section
      data-skeleton-section="rail"
      className={PRICING_RAIL_SECTION}
      aria-labelledby="pricing-plans-heading"
      aria-busy={pending || undefined}
    >
      <h2 id="pricing-plans-heading" className="sr-only">
        {t("plansHeading")}
      </h2>
      {/* Phones see one plan at a time. All four stay in the markup (so the
          prices are in the HTML for everyone and everything), and the three
          that are not picked are display:none below sm. */}
      <PlanSwitcher
        label={t("planShown")}
        plans={plans}
        value={selectedPlanId}
        onChange={onSelectPlan}
        className="mb-3"
      />
      <div className="overflow-hidden rounded-xl border border-border/50 bg-card/50">
        {/* One row of four at lg, a single stack below it. No 2-up
            breakpoint on purpose: two columns cannot be compared across a
            row any better than one can, and it is the only arrangement
            where per-column borders stay predictable. */}
        <div className="grid grid-cols-1 lg:grid-cols-4 lg:grid-rows-[auto_auto_auto_auto_1fr]">
          {plans.map((plan, i) => {
            const price = getPrice(plan.price);
            // A matching plan id is not enough on its own: someone paying
            // monthly who flips the toggle to yearly is looking at a product
            // they are not on, and rendering a disabled "Current Plan" there
            // left the annual price with no entry point anywhere in the
            // product. When the interval is unknown (free, gifted, staff
            // floor, or the lookup failed) this falls back to the old
            // id-only check, so we never offer a switch to the billing
            // period already being paid for.
            // Signed out, currentPlan is the "free" fallback, not a plan
            // anyone is on: it rendered Free as a disabled "Current Plan" to
            // every visitor, so the page's own Start Free button never showed.
            const isSamePlanId = isLoggedIn && currentPlan === plan.id;
            const isCurrentPlan =
              isSamePlanId &&
              (currentInterval === null || currentInterval === billing);
            const isIntervalSwitch = isSamePlanId && !isCurrentPlan;
            const isDowngrade = (planRank.get(plan.id) ?? 0) < currentRank;
            const headingId = `plan-${plan.id}`;
            const productId = plan.stripeId
              ? getStripeProductId(plan.stripeId)
              : null;
            // A trial is only ever for a plan you could otherwise subscribe to,
            // and never for the one you are on, whichever way it is billed.
            const showTrial =
              !pending &&
              trial !== null &&
              productId !== null &&
              plan.price > 0 &&
              !isSamePlanId &&
              !(isStaff && (planRank.get(plan.id) ?? 0) < staffFloorRank);
            const trialLabel = showTrial
              ? t("startTrial", { days: trial.days })
              : null;

            return (
              <div
                key={plan.id}
                className={cn(
                  "flex flex-col gap-5 p-5 lg:gap-0 lg:row-span-5 lg:grid lg:grid-rows-subgrid lg:p-6",
                  // Borders per column rather than divide-x/divide-y: in a
                  // grid those two draw the wrong edges as soon as the
                  // column count changes at a breakpoint.
                  i > 0 &&
                    "border-t border-border/60 lg:border-t-0 lg:border-l",
                  // The popular column used to be a card with shadow-lg, a
                  // coloured glow and a 6px lift. Nothing else in the product
                  // is elevated-and-offset, and hover-lift-plus-shadow is the
                  // single most recognisable marketing-template gesture on a
                  // page whose whole job is to read as honest. A tint and the
                  // pill say it twice, which is already once more than needed.
                  plan.popular && "bg-primary/5",
                  plan.id !== selectedPlanId && "max-sm:hidden",
                  // The picked plan is the only block on a phone, so it has
                  // no neighbour above it for a rule to separate from.
                  i > 0 && plan.id === selectedPlanId && "max-sm:border-t-0",
                )}
              >
                <div className="flex items-center gap-2 lg:pb-4">
                  <h3
                    id={headingId}
                    className={cn(
                      "text-base font-semibold",
                      plan.popular ? "text-primary" : "text-foreground",
                    )}
                  >
                    {plan.name}
                  </h3>
                  {plan.popular && (
                    <span className="inline-flex items-center rounded-full bg-primary px-2 py-0.5 text-xs font-semibold text-primary-foreground">
                      {t("recommended")}
                    </span>
                  )}
                </div>

                <div className="lg:pb-4">
                  <p className="flex items-baseline gap-1">
                    <span className="text-4xl font-semibold tracking-tight tabular-nums text-foreground">
                      {formatUsd(fmt, price)}
                    </span>
                    {plan.price > 0 && (
                      <span className="text-sm text-muted-foreground">
                        {t(billing === "yearly" ? "unitYear" : "unitMonth")}
                      </span>
                    )}
                  </p>
                  {plan.price === 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      {t("freeForever")}
                    </p>
                  )}
                  {plan.price > 0 && isYearly && (
                    <p className="mt-1 text-xs font-medium tabular-nums text-primary">
                      {t("billedAnnually", {
                        price: formatUsd(fmt, Math.round(price / 12)),
                      })}
                    </p>
                  )}
                </div>

                <p className="text-sm leading-relaxed text-muted-foreground lg:pb-5">
                  {plan.positioning}
                </p>

                {/* The action sits above the spec block, not under it: a
                    column that ends in five rows of numbers buries the one
                    control the page exists for. */}
                <div className="lg:pb-6">
                  {pending ? (
                    <SkeletonBlock height={40} className="w-full" />
                  ) : isCurrentPlan ? (
                    <Button
                      variant="outline"
                      className={cn(
                        "w-full h-10",
                        isGifted &&
                          "border-[hsl(var(--warning))]/50 text-[hsl(var(--warning))]",
                      )}
                      disabled
                    >
                      {isGifted ? t("giftedPlan") : t("currentPlan")}
                    </Button>
                  ) : isStaff &&
                    plan.price > 0 &&
                    (planRank.get(plan.id) ?? 0) < staffFloorRank ? (
                    <Button variant="outline" className="w-full h-10" disabled>
                      {t("includedStaff")}
                    </Button>
                  ) : plan.price === 0 ? (
                    <Button
                      variant={plan.popular ? "default" : "outline"}
                      className="w-full h-10"
                      asChild
                    >
                      <Link
                        href={isLoggedIn ? ROUTES.DASHBOARD : ROUTES.SIGNUP}
                      >
                        {isLoggedIn ? t("goToScanner") : t("startFree")}
                      </Link>
                    </Button>
                  ) : isLoggedIn ? (
                    <Button
                      variant={plan.popular ? "default" : "outline"}
                      className="w-full h-10"
                      asChild
                    >
                      <Link href={`/checkout/${productId}`}>
                        {trialLabel ??
                          (isIntervalSwitch
                            ? billing === "yearly"
                              ? t("switchYearly")
                              : t("switchMonthly")
                            : t(isDowngrade ? "downgradeTo" : "upgradeTo", {
                                plan: plan.name,
                              }))}
                      </Link>
                    </Button>
                  ) : (
                    <Button
                      variant={plan.popular ? "default" : "outline"}
                      className="w-full h-10"
                      asChild
                    >
                      {/* "Get Started" named no action and was title case on a
                          sentence-case page. This button goes to /signup, not
                          to checkout, so say what actually happens. */}
                      <Link
                        href={
                          showTrial
                            ? withRedirect(
                                ROUTES.SIGNUP,
                                `/checkout/${productId}`,
                              )
                            : ROUTES.SIGNUP
                        }
                      >
                        {trialLabel ?? t("startFreeLater")}
                      </Link>
                    </Button>
                  )}
                  {showTrial && (
                    <p
                      data-qa="plan-trial-line"
                      className="mt-2 text-xs leading-relaxed text-muted-foreground"
                    >
                      {t("trialLine", { days: trial.days })}
                    </p>
                  )}
                </div>

                <dl
                  aria-labelledby={headingId}
                  className="border-t border-border/50 text-sm"
                >
                  {plan.specs.map((spec) => (
                    <div
                      key={spec.label}
                      className="flex items-baseline justify-between gap-3 border-b border-border/40 py-2 last:border-b-0"
                    >
                      <dt className="text-muted-foreground">{spec.label}</dt>
                      {/* "Unlimited" takes the accent and "None" recedes to
                          the secondary tone, matching how the comparison
                          table below styles the same two values. Full-strength
                          --muted-foreground rather than an opacity variant:
                          the token only clears AA at full strength, and these
                          are values, not decoration. */}
                      <dd
                        className={cn(
                          "shrink-0 font-medium tabular-nums",
                          spec.tone === "unlimited"
                            ? "text-primary"
                            : spec.tone === "none"
                              ? "font-normal text-muted-foreground"
                              : "text-foreground",
                        )}
                      >
                        {spec.value}
                      </dd>
                    </div>
                  ))}
                </dl>
              </div>
            );
          })}
        </div>

        {/* Everything that does not change between tiers, stated once as
            prose. It used to be spread across all four tick lists, which is
            what made them ragged and the real differences hard to find.
            Deliberately a sentence and not a fifth list: after a rail of
            numbers, the one thing left to say is that none of the numbers
            are about detection. */}
        <div className="grid gap-2 border-t border-border/60 bg-muted/30 px-5 py-4 sm:grid-cols-[minmax(0,12rem)_minmax(0,1fr)] sm:gap-6 sm:px-6">
          <h3 className="text-sm font-semibold text-foreground sm:pt-0.5">
            {t("everyPlanTitle")}
          </h3>
          <p className="max-w-3xl text-sm leading-relaxed text-foreground/90">
            {universal}
          </p>
        </div>
      </div>

      <div className="mt-5 flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <div className="space-y-1.5">
          <p className="text-sm text-muted-foreground">{t("usdNote")}</p>
          <p className="max-w-2xl text-sm text-muted-foreground">
            {t("changesNote", { date: changesDate ?? changesEffectiveDate })}
          </p>
        </div>
        <a
          href="#compare"
          className="-my-1 rounded-sm py-1 text-sm font-medium text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
        >
          {t("lineByLineLink")}
        </a>
      </div>
    </section>
  );
}
