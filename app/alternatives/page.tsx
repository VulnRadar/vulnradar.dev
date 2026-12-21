import type { Metadata } from "next";
import Link from "next/link";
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
  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Alternatives", path: "/alternatives" },
  ];

  return (
    <SeoPageShell>
      <BreadcrumbStructuredData items={breadcrumb} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <Breadcrumbs items={breadcrumb} />

        <header className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance">
            How {APP_NAME} compares
          </h1>
          <p className="mt-4 text-base sm:text-lg text-muted-foreground leading-relaxed">
            {APP_NAME} is an open-source, GPL-3.0 web vulnerability scanner you
            can self-host. Here is an honest look at where it fits next to the
            better-known commercial tools and the free ones. No invented
            competitor prices, no disparagement.
          </p>
          {/* Its own paragraph on purpose: the features-knowledge compiler
              quotes the one under the h1, and discards it whole if it holds an
              expression it cannot resolve. */}
          <p className="mt-3 text-base sm:text-lg text-muted-foreground leading-relaxed">
            There is a free tier, and paid plans start at ${CHEAPEST_PAID} a
            month.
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
                      {APP_NAME} vs {alt.name}
                    </h2>
                    <span className="text-xs text-muted-foreground">
                      {alt.category}
                    </span>
                  </div>
                  <p className="mt-1.5 text-sm text-muted-foreground leading-relaxed">
                    {alt.summary}
                  </p>
                  {pricing && (
                    <p className="mt-2.5 grid gap-x-2 border-t border-border/50 pt-2.5 text-xs sm:grid-cols-[minmax(0,7rem)_minmax(0,1fr)]">
                      <span className="font-mono uppercase tracking-wider text-muted-foreground">
                        Their pricing
                      </span>
                      <span className="text-foreground/90">{pricing.them}</span>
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
            Where the others are stronger
          </h2>
          <p className="text-muted-foreground leading-relaxed max-w-2xl">
            {APP_NAME} is a scanner you run against a URL. Several of these
            tools do something it does not, and for that job they are the better
            pick.
          </p>
          <dl className="mt-6 divide-y divide-border/50 border-y border-border/50">
            {TOOL_STRENGTHS.map((t) => (
              <div
                key={t.tool}
                className="grid gap-1 py-3 sm:grid-cols-[minmax(0,10rem)_minmax(0,1fr)] sm:gap-6"
              >
                <dt className="text-sm font-medium text-foreground">
                  {t.slug ? (
                    <Link
                      href={`/alternatives/${t.slug}`}
                      className="-my-1.5 inline-block rounded-sm py-1.5 text-primary underline-offset-4 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {t.tool}
                    </Link>
                  ) : (
                    t.tool
                  )}
                </dt>
                <dd className="text-sm text-muted-foreground leading-relaxed">
                  {t.stronger}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section id="where-vulnradar" className="mt-12">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
            Where {APP_NAME} is stronger
          </h2>
          <ul className="space-y-2 text-muted-foreground leading-relaxed list-disc pl-5 max-w-2xl">
            {VULNRADAR_STRENGTHS.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </section>

        <section id="not-tested" className="mt-12">
          <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-4 text-balance">
            What {APP_NAME} does not test
          </h2>
          <p className="text-muted-foreground leading-relaxed max-w-2xl">
            A scan is a fast first pass, not a penetration test. These are the
            gaps to cover another way.{" "}
            <Link
              href="/docs/scanning#not-tested"
              className="text-primary underline underline-offset-4"
            >
              The scanning docs
            </Link>{" "}
            have the detail.
          </p>
          <ul className="mt-4 space-y-2 text-muted-foreground leading-relaxed list-disc pl-5 max-w-2xl">
            {NOT_TESTED.map((n) => (
              <li key={n.name}>
                <span className="font-medium text-foreground">{n.name}.</span>{" "}
                {n.fact}
              </li>
            ))}
          </ul>
        </section>
      </div>

      <ScanCta
        heading={`Try ${APP_NAME} before you compare specs`}
        body="Paste a URL and see the findings for yourself: a quick scan of one page typically finishes in seconds, and a deep crawl takes longer. The free tier needs no card, and the whole engine is open source if you would rather self-host."
      />
    </SeoPageShell>
  );
}
