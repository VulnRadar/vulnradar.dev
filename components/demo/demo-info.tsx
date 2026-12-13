import { useTranslations } from "next-intl";
import { APP_NAME, APP_REPO } from "@/lib/config/client-constants";

export function DemoInfo() {
  const t = useTranslations("demo");
  return (
    // A step off the hero's surface instead of a rule under it, and a step
    // short of the closing CTA's, so the page reads base, alt, contrast.
    // Two columns from lg: the question on the left, the answer on the right.
    <section className="tile-alt mt-8 py-12 sm:py-16">
      <div className="max-w-6xl mx-auto grid grid-cols-1 gap-6 px-4 sm:px-6 lg:grid-cols-[minmax(0,4fr)_minmax(0,6fr)] lg:gap-14">
        <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
          {t("whyTitle")}
        </h2>

        <div>
          <div className="space-y-3.5 text-muted-foreground leading-relaxed text-[15px] sm:text-[15.5px]">
            <p>{t("whyP1")}</p>
            <p>
              {t.rich("whyP2", {
                link: (chunks) => (
                  <a
                    href={`https://github.com/${APP_REPO}`}
                    target="_blank"
                    rel="noreferrer"
                    className="text-primary hover:underline underline-offset-4 rounded-sm focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {chunks}
                  </a>
                ),
              })}
            </p>
          </div>

          <blockquote className="mt-6 max-w-[44ch] border-l-2 border-primary pl-5">
            <p className="text-lg sm:text-xl font-medium leading-snug tracking-tight text-foreground text-balance">
              {t("whyQuote", { app: APP_NAME })}
            </p>
          </blockquote>
        </div>
      </div>
    </section>
  );
}
