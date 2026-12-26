import Link from "next/link";
import { useTranslations } from "next-intl";
import { ROADMAP_RELEASES } from "@/components/roadmap/releases";
import { Button } from "@/components/ui/button";
import { ROUTES } from "@/lib/config/constants";

/** The next three releases, a line each, and the way to the whole plan. */
export function LandingRoadmap() {
  const t = useTranslations("roadmap");
  const tl = useTranslations("landing");

  return (
    <section className="tile-base py-8 sm:py-20">
      <div className="mx-auto grid max-w-6xl gap-6 px-4 sm:px-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:gap-12">
        <div>
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
            {t("title")}
          </h2>
          <Button asChild variant="outline">
            <Link href={ROUTES.ROADMAP}>{tl("roadmap.cta")}</Link>
          </Button>
        </div>
        <ol className="space-y-5">
          {ROADMAP_RELEASES.map(({ version, key }) => (
            <li key={key} className="flex gap-4">
              <span className="w-8 shrink-0 font-mono text-sm leading-6 text-muted-foreground">
                {version}
              </span>
              <div>
                <h3 className="text-base font-medium text-foreground">
                  {t(`releases.${key}.title`)}
                </h3>
                <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
                  {t(`releases.${key}.summary`)}
                </p>
              </div>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
