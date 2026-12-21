import { useTranslations } from "next-intl";
import { CHECKS_SPLIT_LABEL } from "@/lib/config/constants";
import { PhoneDisclosure } from "./phone-disclosure";

const SUPPORTING = ["install", "fixes", "audit", "api"] as const;

export function LandingFeatures() {
  const t = useTranslations("landing");

  return (
    <section className="tile-contrast py-8 sm:py-24">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] gap-6 lg:gap-14 items-start">
          {/* rounded-xl, not rounded-2xl: the radius ladder in STYLE.md tops
              out at xl for a page-level panel. */}
          <div className="rounded-xl border border-primary/20 bg-primary/10 p-5 sm:p-8">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
              {t("features.headline")}
            </h2>
            <p className="text-muted-foreground leading-relaxed mb-4">
              {t("features.p1", { split: CHECKS_SPLIT_LABEL })}
            </p>
            <p className="text-muted-foreground leading-relaxed">
              {t("features.p2")}
            </p>
          </div>

          {/* Four short claims: tap-to-open rows on a phone, the full text
              in a column from sm up. */}
          <div className="divide-y divide-border/50">
            {SUPPORTING.map((id) => (
              <PhoneDisclosure
                key={id}
                className="sm:py-5 sm:first:pt-0 sm:last:pb-0"
                summary={
                  <h3 className="text-sm font-semibold text-foreground sm:mb-1.5">
                    {t(`features.${id}.title`)}
                  </h3>
                }
                summaryClassName="sm:block"
              >
                <p className="text-sm text-muted-foreground leading-relaxed max-sm:pb-4">
                  {t(`features.${id}.desc`)}
                </p>
              </PhoneDisclosure>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
