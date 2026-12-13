import { useTranslations } from "next-intl";
import { PhoneDisclosure } from "./phone-disclosure";

interface LandingHowItWorksProps {
  categoryCount: number;
}

const PROSE =
  "space-y-4 text-muted-foreground leading-relaxed text-[15px] sm:text-base";

export function LandingHowItWorks({ categoryCount }: LandingHowItWorksProps) {
  const t = useTranslations("landing");

  return (
    <section className="pb-8 sm:pb-20">
      <div className="max-w-3xl mx-auto px-4 sm:px-6">
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-5 sm:mb-6 text-balance">
          {t("howItWorks.heading")}
        </h2>

        <div className={PROSE}>
          <p>{t("howItWorks.p1")}</p>
          <p>{t("howItWorks.p2", { categories: categoryCount })}</p>
        </div>

        <blockquote className="my-6 sm:my-8 border-l-2 border-primary pl-5 sm:pl-6">
          <p className="text-lg sm:text-xl font-medium tracking-tight text-foreground text-balance">
            {t("howItWorks.pullquote")}
          </p>
        </blockquote>

        {/* Two paragraphs of detail: a phone gets them behind one row, a wide
            screen reads them in line. */}
        <PhoneDisclosure
          summary={<span>{t("howItWorks.detailSummary")}</span>}
          summaryClassName="text-sm font-semibold text-primary sm:hidden"
        >
          <div className={`${PROSE} max-sm:pb-2 max-sm:pt-2`}>
            <p>{t("howItWorks.p3")}</p>
            <p>{t("howItWorks.p4")}</p>
          </div>
        </PhoneDisclosure>
      </div>
    </section>
  );
}
