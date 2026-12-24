"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { PRICING_HERO_SECTION } from "./pricing-sections";
import { WHAT_PAYING_BUYS_KEY } from "./what-paying-buys";

interface PricingHeroProps {
  billing: "monthly" | "yearly";
  onBillingChange: (billing: "monthly" | "yearly") => void;
  /** "p" in the loading picture: both are in the HTML a crawler reads, and
   *  the page has one h1. */
  titleAs?: "h1" | "p";
}

export function PricingHero({
  billing,
  onBillingChange,
  titleAs: Title = "h1",
}: PricingHeroProps) {
  const t = useTranslations("pricing");
  return (
    // No rule under it: the hero and the plan rail below are one unit (the
    // billing toggle up here prices the cards down there), so they share the
    // page surface and the first change of surface is the comparison table.
    <section data-skeleton-section="hero">
      <div className={PRICING_HERO_SECTION}>
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-8 lg:gap-12 lg:items-end">
          <div className="max-w-2xl">
            {/* Tier A exactly (STYLE.md typography, which names /pricing as
                the Tier A reference). The lg:text-5xl this carried was a third
                H1 size, and it made this title bigger than the one on /demo,
                /security and every /checks page. Same fix demo-hero already
                had. */}
            <Title className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
              {t("heroTitle")}
            </Title>
            {/* This sentence used to offer a bigger retention window as one of
                the things paying gets you. Retention is unlimited on every
                plan including free, so it named a thing paying does not buy;
                WHAT_PAYING_BUYS_KEY reads the config instead of restating it. */}
            <p className="text-base sm:text-lg text-muted-foreground text-pretty leading-relaxed">
              {t("heroBody", { buys: t(WHAT_PAYING_BUYS_KEY) })}
            </p>
          </div>

          {/* Compact pill, same natural width on every breakpoint -- a
              full-width mobile toggle was tried and looked worse: stretching
              "Monthly"/"Yearly 2 months free" edge to edge reads as a much bigger
              control than it needs to be. Desktop still gets the grid's
              right-aligned placement via lg:self-end. */}
          <div
            role="group"
            aria-label={t("billingPeriod")}
            className="inline-flex items-center gap-0.5 p-1 rounded-lg bg-muted/50 border border-border/50 mx-auto lg:mx-0 lg:self-end lg:shrink-0"
          >
            <button
              type="button"
              aria-pressed={billing === "monthly"}
              onClick={() => onBillingChange("monthly")}
              className={cn(
                "px-4 py-2.5 lg:py-2 rounded-md text-sm font-medium transition-colors",
                focus.ring,
                billing === "monthly"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("monthly")}
            </button>
            <button
              type="button"
              aria-pressed={billing === "yearly"}
              onClick={() => onBillingChange("yearly")}
              className={cn(
                "px-4 py-2.5 lg:py-2 rounded-md text-sm font-medium transition-colors flex items-center justify-center gap-2",
                focus.ring,
                billing === "yearly"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground",
              )}
            >
              {t("yearly")}
              <span className="text-[10px] bg-primary/10 text-primary font-semibold px-1.5 py-0.5 rounded-md">
                {t("twoMonthsFree")}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
