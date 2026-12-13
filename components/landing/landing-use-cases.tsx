import { useTranslations } from "next-intl";
import { BULK_URLS_FREE, BULK_URLS_TOP } from "./plan-facts";
import { PhoneDisclosure } from "./phone-disclosure";

const USE_CASES = ["developers", "security", "platform"] as const;

export function LandingUseCases() {
  const t = useTranslations("landing");

  return (
    <section className="tile-alt py-8 sm:py-20">
      <div className="max-w-5xl mx-auto px-4 sm:px-6">
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 sm:mb-8 text-balance">
          {t("useCases.heading")}
        </h2>

        {/* Three audiences, one row each: a name on the left and the two
            sentences beside it on a wide screen, a tap-to-open row on a
            phone. */}
        <div className="divide-y divide-border/50 border-y border-primary/20">
          {USE_CASES.map((id) => (
            <PhoneDisclosure
              key={id}
              className="sm:grid sm:grid-cols-[minmax(0,180px)_minmax(0,1fr)] sm:gap-8 sm:py-6"
              summaryClassName="text-sm font-semibold text-foreground sm:items-start sm:pt-0.5"
              summary={<span>{t(`useCases.${id}.audience`)}</span>}
            >
              <div className="space-y-2 max-sm:pb-4">
                <p className="text-foreground leading-relaxed">
                  {t(`useCases.${id}.situation`)}
                </p>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {t(`useCases.${id}.detail`, {
                    free: BULK_URLS_FREE,
                    top: BULK_URLS_TOP,
                  })}
                </p>
              </div>
            </PhoneDisclosure>
          ))}
        </div>
      </div>
    </section>
  );
}
