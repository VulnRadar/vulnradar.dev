"use client";

import { useTranslations } from "next-intl";
import { SkeletonRegion } from "@/components/shared/skeleton";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { PricingHero } from "@/components/pricing/pricing-hero";
import { PricingCards } from "@/components/pricing/pricing-cards";
import { PricingFeatures } from "@/components/pricing/pricing-features";
import { PricingFaq } from "@/components/pricing/pricing-faq";
import { PricingCta } from "@/components/pricing/pricing-cta";
import { buildPlans, universalCopy } from "@/components/pricing/build-plans";
import { usePricingViewer } from "@/components/pricing/pricing-viewer";
import { useTrialOfferHint } from "@/components/pricing/trial-offer-hint";
import { DEFAULT_PHONE_PLAN_ID } from "@/components/pricing/pricing-sections";
import { isStaffRole } from "@/lib/auth/permissions-client";
import { CATALOG_PLAN_LIMITS } from "@/lib/hooks/use-plan-limits";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { useFormatters } from "@/lib/i18n/hooks";

/** The values that can still change (price, quotas, the button's words) read
 *  as bones; everything else on the rail is already true. */
const PENDING =
  "[&_.text-4xl]:rounded-md [&_.text-4xl]:bg-muted [&_.text-4xl]:text-transparent [&_dd]:rounded-md [&_dd]:bg-muted [&_dd]:text-transparent [&_a]:text-transparent";

/**
 * /pricing for the route-level loading.tsx: the real hero and the real plan
 * rail over the catalog's numbers, so it wraps exactly as the page does on any
 * font, then the real static sections under it.
 */
export function PricingSkeleton() {
  const t = useTranslations("pricing");
  const fmt = useFormatters();
  const trial = useTrialOfferHint();
  const { me, pending, seededInterval } = usePricingViewer();
  const { planChangesEffectiveDate } = useClientConfig();
  return (
    <PublicPageShell fullBleed>
      <SkeletonRegion label={t("loading")}>
        <PricingHero titleAs="p" billing="monthly" onBillingChange={() => {}} />
        <div className={PENDING}>
          <PricingCards
            plans={buildPlans(CATALOG_PLAN_LIMITS, t, fmt)}
            billing="monthly"
            currentPlan={me?.plan ?? "free"}
            currentInterval={seededInterval}
            isGifted={!!me?.giftedSubscription}
            isLoggedIn={!!me?.userId}
            isStaff={isStaffRole(me?.role ?? null)}
            pending={pending}
            universal={universalCopy(t)}
            selectedPlanId={DEFAULT_PHONE_PLAN_ID}
            onSelectPlan={() => {}}
            trial={trial}
            changesEffectiveDate={planChangesEffectiveDate}
          />
        </div>
      </SkeletonRegion>

      <PricingFeatures />
      <PricingFaq trialDays={trial?.days} />
      <PricingCta isLoggedIn={!!me?.userId} pending={pending} />
    </PublicPageShell>
  );
}
