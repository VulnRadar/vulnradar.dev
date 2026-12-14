import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ROUTES, BILLING_PLAN_LIMITS } from "@/lib/config/client-constants";
import { PLANS, shortPlanName } from "@/lib/billing/catalog";
import Link from "next/link";
import { useFormatters } from "@/lib/i18n/hooks";
import { formatUsd } from "./format-usd";

interface PricingCtaProps {
  isLoggedIn: boolean;
}

const CHEAPEST_PAID = PLANS.find((p) => p.priceInCents > 0);

export function PricingCta({ isLoggedIn }: PricingCtaProps) {
  const t = useTranslations("pricing");
  const fmt = useFormatters();
  return (
    // The page's one strong surface step, and the conversion point, so it is
    // the band that should stop someone. It was a border-t over a bg-muted/30
    // wash, which is not a step on the tile ladder and so did not re-pitch the
    // way tile-contrast does between the themes.
    <section className="tile-contrast">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-8 items-center">
          <div>
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3 text-balance">
              {t("ctaTitle")}
            </h2>
            <p className="text-muted-foreground max-w-xl leading-relaxed">
              {CHEAPEST_PAID
                ? t("ctaBodyPaid", {
                    free: BILLING_PLAN_LIMITS.free,
                    plan: shortPlanName(CHEAPEST_PAID.name),
                    price: formatUsd(fmt, CHEAPEST_PAID.priceInCents / 100),
                  })
                : t("ctaBody", { free: BILLING_PLAN_LIMITS.free })}
            </p>
          </div>
          <div className="flex flex-col sm:flex-row lg:flex-col gap-3 shrink-0">
            <Button asChild size="lg" shape="pill" className="h-11 px-6 gap-2">
              <Link href={isLoggedIn ? ROUTES.DASHBOARD : ROUTES.SIGNUP}>
                {isLoggedIn ? t("goToScanner") : t("ctaStart")}
              </Link>
            </Button>
            <Button
              asChild
              size="lg"
              shape="pill"
              variant="outline"
              className="h-11 px-6"
            >
              <Link href={ROUTES.DOCS}>{t("ctaDocs")}</Link>
            </Button>
          </div>
        </div>
      </div>
    </section>
  );
}
