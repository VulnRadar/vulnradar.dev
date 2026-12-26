import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { ArrowRight } from "lucide-react";
import { clampText, pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import { SeoPageShell, Breadcrumbs, ScanCta } from "@/lib/seo/seo-ui";
import { CHEAPEST_PAID, getAllAlternatives } from "@/lib/seo/alternatives";
import {
  NOT_TESTED,
  TOOL_STRENGTHS,
  VULNRADAR_STRENGTHS,
} from "@/lib/seo/not-tested";
import { getAlternativeWords } from "@/lib/seo/alternatives-words";
import { APP_NAME } from "@/lib/config/constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";

const ALTERNATIVES = getAllAlternatives();

// Names come from the data, never a hand-written list: this description used
// to end "...Probely, and IntelliRadar" long after the IntelliRadar entry was
// deleted for having nothing factual to say, so the search snippet promised a
// comparison the page could not show.
const NAME_LIST = ALTERNATIVES.map((a) => a.name);
const NAMES =
  NAME_LIST.length > 1
    ? `${NAME_LIST.slice(0, -1).join(", ")} and ${NAME_LIST[NAME_LIST.length - 1]}`
    : (NAME_LIST[0] ?? "");

export const metadata: Metadata = pageMetadata({
  title: "Open-Source Scanner Alternatives Compared",
  // Clamped because the name list grows with the data.
  description: clampText(
    `How ${APP_NAME}, an open-source GPL-3.0 scanner, compares to ${NAMES}.`,
  ),
  path: "/alternatives",
  keywords: [
    "vulnerability scanner alternatives",
    "open source vulnerability scanner",
    "web application scanner comparison",
    ...ALTERNATIVES.map((a) => `${a.name.toLowerCase()} alternative`),
  ],
});

export default async function AlternativesIndexPage() {
  const t = await getTranslations("alternatives");
  const word = await getAlternativeWords();
  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Alternatives", path: "/alternatives" },
  ];
  const trail = [
    { name: t("home"), path: "/" },
    { name: t("crumb"), path: "/alternatives" },
  ];

  return (
    <SeoPageShell>
      <BreadcrumbStructuredData items={breadcrumb} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <Breadcrumbs items={trail} label={t("breadcrumb")} />

        <header className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance">
            {t("index.title", { app: APP_NAME })}
          </h1>
          <p className="mt-4 text-base sm:text-lg text-muted-foreground leading-relaxed">
            {t("index.lead", { app: APP_NAME })}
          </p>
          {/* Its own paragraph on purpose: the features-knowledge compiler
              quotes the one under the h1, and discards it whole if it holds an
              expression it cannot resolve. */}
          <p className="mt-3 text-base sm:text-lg text-muted-foreground leading-relaxed">
            {t("index.pricing", { price: CHEAPEST_PAID })}
          </p>
        </header>

        {/* Each row carries the competitor's own pricing model, read from the
            same comparison data its detail page renders. Four rows of name +
            category + prose are four rows that look identical; the pricing
            model is the fact people are actually here to line up, and it was
            buried one click deeper. */}
        <div className="mt-10 space-y-3">
          {ALTERNATIVES.map((alt) => {
            const pricing = alt.rows.find((r) => r.feature === "Pricing model");
            return (
              <Link
                key={alt.slug}
                href={`/alternatives/${alt.slug}`}
                className={cn(
                  "group flex items-start justify-between gap-4 rounded-xl border border-border bg-card p-5 hover:border-primary/40 transition-colors",
                  focus.ring,
                )}
              >
                <div className="min-w-0">
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <h2 className="text-base font-semibold tracking-tight text-foreground group-hover:text-primary transition-colors">
                      {t("index.versus", { app: APP_NAME, name: alt.name })}
                    </h2>
                    <span className="text-xs text-muted-foreground">
                      {word(alt.category)}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    {word(alt.summary)}
                  </p>
                  {pricing && (
                    <p className="mt-2.5 grid gap-x-2 border-t border-border/50 pt-2.5 text-xs sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)]">
                      <span className="font-mono uppercase tracking-wider text-muted-foreground">
                        {t("index.theirPricing")}
                      </span>
                      <span className="text-foreground/90">
                        {word(pricing.them)}
                      </span>
                    </p>
                  )}
                </div>
                <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0 mt-1" />
              </Link>
            );
          })}
        </div>

        {/* Prose and two plain lists, not a grid of cards: the point of this
            block is the trade, and a trade reads better as sentences. */}
        <section id="where-stronger" className="mt-12">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
            {t("index.othersTitle")}
          </h2>
          <p className="text-muted-foreground leading-relaxed max-w-2xl">
            {t("index.othersBody", { app: APP_NAME })}
          </p>
          <dl className="mt-6 divide-y divide-border/50 border-y border-border/50">
            {TOOL_STRENGTHS.map((s) => (
              <div
                key={s.tool}
                className="grid gap-1 py-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:gap-6"
              >
                <dt className="text-sm font-medium text-foreground">
                  {s.slug ? (
                    <Link
                      href={`/alternatives/${s.slug}`}
                      className="-my-1.5 inline-block rounded-sm py-1.5 text-primary underline-offset-4 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {s.tool}
                    </Link>
                  ) : (
                    s.tool
                  )}
                </dt>
                <dd className="text-sm text-muted-foreground leading-relaxed">
                  {word(s.stronger)}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="where-vulnradar" className="mt-12">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
            {t("index.oursTitle", { app: APP_NAME })}
          </h2>
          <ul className="space-y-2 text-muted-foreground leading-relaxed list-disc pl-5 max-w-2xl">
            {VULNRADAR_STRENGTHS.map((s) => (
              <li key={s}>{word(s)}</li>
            ))}
          </ul>
        </section>

        <section id="not-tested" className="mt-12">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
            {t("index.notTestedTitle", { app: APP_NAME })}
          </h2>
          <p className="text-muted-foreground leading-relaxed max-w-2xl">
            {t.rich("index.notTestedBody", {
              link: (chunks) => (
                <Link
                  href="/docs/scanning#not-tested"
                  className="text-primary underline underline-offset-4"
                >
                  {chunks}
                </Link>
              ),
            })}
          </p>
          <ul className="mt-4 space-y-2 text-muted-foreground leading-relaxed list-disc pl-5 max-w-2xl">
            {NOT_TESTED.map((n) => (
              <li key={n.name}>
                <span className="font-medium text-foreground">
                  {word(n.name)}
                  {t("stop")}
                </span>{" "}
                {word(n.fact)}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <ScanCta
        heading={t("index.ctaHeading", { app: APP_NAME })}
        body={t("index.ctaBody")}
        demoLabel={t("demo")}
        docsLabel={t("docs")}
      />
    </SeoPageShell>
  );
}
