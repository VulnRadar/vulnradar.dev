import type { Metadata } from "next";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { getLocale, getTranslations } from "next-intl/server";
import { groupNumbers } from "@/lib/i18n/format";
import { ChevronRight } from "lucide-react";
import { Button } from "@/components/ui/button";
import { checkText, loadCheckWords } from "@/lib/i18n/check-text/load";
import { pageMetadata } from "@/lib/seo/metadata";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import { SeoPageShell, ScanCta } from "@/lib/seo/seo-ui";
import { ChecksFilter } from "./checks-filter";
import { CategoryTabs } from "./category-tabs";
import {
  SEO_CATEGORIES,
  getChecksInCategory,
  getSeoCategoryCounts,
  type SeoCheck,
} from "@/lib/seo/checks-content";
import { APP_NAME, APP_REPO, TOTAL_CHECKS_LABEL } from "@/lib/config/constants";
import { useSeverityLabel } from "@/lib/i18n/hooks";

import { EXACT_CHECK_CATEGORY_COUNT } from "@/lib/config/check-stats.generated";

const TITLE = "Every Web Vulnerability Check, With Fixes";
// Deliberately NO second count. This page used to print its own rounded
// figure for "checks with a fix guide", which put a third number in front of
// the reader next to the headline count and the category count. The
// distinction it was drawing is real but it belongs in a sentence, not in a
// number nobody can reconcile. One label, from config, everywhere.

// Two numbers, both true, one click apart in the search results: the landing
// page's meta description says TOTAL_CHECKS_LABEL ("795+", counting the
// PageCheck-architecture detectors that have no standalone page yet)
// and this page counts only the ones with a public fix guide. Presented alone
// the smaller number read as the larger one having been marketing. State both
// so they reconcile instead of contradicting.
//
// The description used to carry that reconciliation in full, ~283 characters
// that then contradicted themselves ("the rest have no standalone page",
// followed by "every one has a page"). It says "most" now, which is true, and
// leaves the explanation to the FAQ below.
const COUNT_SENTENCE = `${TOTAL_CHECKS_LABEL} checks across ${EXACT_CHECK_CATEGORY_COUNT} categories. Most have a page here: what the check detects, why it matters and how to fix it.`;

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: COUNT_SENTENCE,
  path: "/checks",
  keywords: [
    "web vulnerability checks",
    "security checks list",
    "vulnerability scanner checks",
    "website security checklist",
    "owasp checks list",
  ],
});

/** Rows a group shows before the rest go behind its own disclosure. */
const GROUP_PREVIEW_ROWS = 14;
/** Groups that start open: the two biggest ways into the catalogue. */
const OPEN_GROUPS = 2;

/**
 * One check, as a full-width link: the title on the left, the severity on the
 * right. The link is the whole row and the row is 44px, so the target is the
 * row and not the 19px of text inside it (CLAUDE.md, target size).
 *
 * data-check is the filter island's haystack. The id matters as much as the
 * title, since the id is what a finding, the API and a CI gate all refer to.
 * The title is a catalogue string, not user data, and wraps instead of being
 * clipped: "API Key or Secret Hardcoded in Client JavaScript" needs about
 * 300px and a phone row has about 250.
 */
function CheckRow({ check: c, title }: { check: SeoCheck; title: string }) {
  const severityLabel = useSeverityLabel();
  const tone = `var(--severity-${c.severity})`;
  return (
    <Link
      href={`/checks/${c.id}`}
      data-check={`${title} ${c.title} ${c.id}`.toLowerCase()}
      data-severity={c.severity}
      className="grid min-h-11 grid-cols-[minmax(0,1fr)_auto] items-center gap-3 border-t border-border/50 px-4 py-1.5 transition-colors hover:bg-muted/35 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
    >
      <span className="py-1.5 text-sm font-medium leading-snug text-foreground">
        {title}
      </span>
      <span
        className="inline-flex items-center gap-1.5 text-xs font-semibold"
        style={{ color: `hsl(${tone})` }}
      >
        <span
          aria-hidden="true"
          className="h-1.5 w-1.5 shrink-0 rounded-full"
          style={{ backgroundColor: `hsl(${tone})` }}
        />
        {severityLabel(c.severity)}
      </span>
    </Link>
  );
}

export default async function ChecksIndexPage() {
  const t = await getTranslations("checks");
  const tCategory = await getTranslations("landing.categories.items");
  const locale = await getLocale();
  const words = await loadCheckWords(locale);
  const total = groupNumbers(TOTAL_CHECKS_LABEL, locale);
  const counts = getSeoCategoryCounts();
  const faq = [
    {
      question: t("index.countQ", { app: APP_NAME }),
      answer: t("index.countA", {
        app: APP_NAME,
        count: total,
        categories: EXACT_CHECK_CATEGORY_COUNT,
      }),
    },
    { question: t("index.everyQ"), answer: t("index.everyA") },
    { question: t("index.paidQ"), answer: t("index.paidA") },
  ];
  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Checks", path: "/checks" },
  ];
  const tabs = [
    { href: "/checks", label: t("all"), count: total },
    ...SEO_CATEGORIES.map((cat) => ({
      href: `/checks/category/${cat}`,
      label: tCategory(`${cat}.label`),
      count: counts[cat],
    })),
  ];

  return (
    <SeoPageShell>
      <BreadcrumbStructuredData items={breadcrumb} />

      <div className="max-w-6xl mx-auto px-4 sm:px-6 pt-8 sm:pt-12 pb-4">
        <header className="max-w-3xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance">
            {t("index.title", { app: APP_NAME })}
          </h1>
          <p className="mt-3 max-w-[64ch] text-[15.5px] sm:text-base text-muted-foreground leading-relaxed">
            {t("index.lead", {
              count: total,
              categories: EXACT_CHECK_CATEGORY_COUNT,
            })}
          </p>
          {/* Independent counts, so a calm line: the number in the foreground
              colour, the label muted, nothing coloured per number. */}
          <dl className="mt-5 grid max-w-lg grid-cols-3 gap-x-4 border-b border-border pb-4 text-[13px] sm:flex sm:max-w-none sm:gap-x-8">
            {[
              { value: total, label: t("index.statChecks") },
              {
                value: EXACT_CHECK_CATEGORY_COUNT,
                label: t("index.statCategories"),
              },
              { value: 0, label: t("index.statAgents") },
            ].map((stat) => (
              <div
                key={stat.label}
                className="flex flex-col-reverse gap-0.5 sm:flex-row-reverse sm:items-baseline sm:justify-end sm:gap-1.5"
              >
                <dt className="text-muted-foreground">{stat.label}</dt>
                <dd className="text-[15px] font-semibold tabular-nums text-foreground">
                  {stat.value}
                </dd>
              </div>
            ))}
          </dl>
        </header>

        <div className="mt-7 grid grid-cols-1 gap-x-10 gap-y-4 lg:grid-cols-[232px_minmax(0,1fr)]">
          {/* The category browser: a sticky rail from lg, a scrolling row of
              the same links below it. Each link goes to that category's own
              page, with the blurb and a fix guide per check. */}
          <aside aria-label={t("index.browse")} className="hidden lg:block">
            <div className="sticky top-24 max-h-[calc(100vh-8rem)] overflow-y-auto pr-1 text-[13.5px]">
              <h2 className="mb-2 px-2.5 text-base font-semibold tracking-tight text-foreground">
                {t("index.browse")}
              </h2>
              {tabs.map((tab, i) => (
                <Link
                  key={tab.href}
                  href={tab.href}
                  aria-current={i === 0 ? "page" : undefined}
                  className={`flex min-h-9 items-center justify-between gap-2 rounded-md px-2.5 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring ${
                    i === 0
                      ? "bg-muted text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground"
                  }`}
                >
                  <span>{i === 0 ? t("allCategories") : tab.label}</span>
                  <b className="font-mono text-[12.5px] font-medium tabular-nums">
                    {tab.count}
                  </b>
                </Link>
              ))}
            </div>
          </aside>

          <div className="min-w-0">
            <CategoryTabs tabs={tabs} />

            {/* Full crawlable index. Every link is in the server HTML; the
                filter island only hides rows, so JS-off and crawler views are
                the complete list. */}
            <section aria-labelledby="all-checks">
              <h2 id="all-checks" className="sr-only">
                {t("index.listHeading")}
              </h2>
              <ChecksFilter>
                {SEO_CATEGORIES.map((cat, index) => {
                  const checks = getChecksInCategory(cat);
                  const label = tCategory(`${cat}.label`);
                  const blurb = tCategory(`${cat}.blurb`);
                  const shown = checks.slice(0, GROUP_PREVIEW_ROWS);
                  const rest = checks.slice(GROUP_PREVIEW_ROWS);
                  return (
                    <details
                      key={cat}
                      open={index < OPEN_GROUPS}
                      data-default-open={index < OPEN_GROUPS}
                      className="group overflow-hidden rounded-xl border border-border bg-card"
                    >
                      <summary className="flex min-h-13 cursor-pointer list-none items-center gap-2.5 px-4 text-[15px] font-semibold text-foreground marker:content-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                        <ChevronRight
                          aria-hidden="true"
                          className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                        />
                        <span data-label>{label}</span>
                        {/* The blurb sits in the closed row on a wide screen
                            and under the open one everywhere, never both. */}
                        <span
                          title={blurb}
                          className="ml-1 hidden min-w-0 flex-1 truncate text-[13px] font-normal text-muted-foreground sm:inline group-open:sm:hidden"
                        >
                          {blurb}
                        </span>
                        {/* data-count carries the unfiltered total so the
                            filter island can show a live match count here and
                            put the real one back when the filter is cleared. */}
                        <span
                          data-count={checks.length}
                          className="ml-auto font-mono text-[12.5px] font-medium tabular-nums text-muted-foreground"
                        >
                          {checks.length}
                        </span>
                      </summary>
                      <p className="hidden px-4 pb-3 text-[13px] leading-relaxed text-muted-foreground group-open:block">
                        {blurb}
                      </p>
                      {shown.map((c) => (
                        <CheckRow
                          key={c.id}
                          check={c}
                          title={checkText(words, c.title)}
                        />
                      ))}
                      {rest.length > 0 && (
                        <details className="group/more">
                          <summary className="flex min-h-11 cursor-pointer list-none items-center gap-2 border-t border-border/50 px-4 text-[13.5px] font-medium text-primary marker:content-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset">
                            <ChevronRight
                              aria-hidden="true"
                              className="h-3.5 w-3.5 shrink-0 transition-transform group-open/more:rotate-90"
                            />
                            <span className="group-open/more:hidden">
                              {t("index.showMore", {
                                count: rest.length,
                                category: label,
                              })}
                            </span>
                            <span className="hidden group-open/more:inline">
                              {t("index.hide", {
                                count: rest.length,
                                category: label,
                              })}
                            </span>
                          </summary>
                          {rest.map((c) => (
                            <CheckRow
                              key={c.id}
                              check={c}
                              title={checkText(words, c.title)}
                            />
                          ))}
                        </details>
                      )}
                    </details>
                  );
                })}
              </ChecksFilter>
            </section>
          </div>
        </div>
      </div>

      <section className="tile-alt mt-14 py-16 sm:py-20">
        <div className="max-w-6xl mx-auto grid grid-cols-1 gap-8 px-4 sm:px-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] lg:gap-12">
          <div>
            <h2 className="mb-2.5 text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              {t("index.howTitle", { app: APP_NAME })}
            </h2>
            <p className="text-sm leading-relaxed text-muted-foreground">
              {t("index.howIntro")}
            </p>
          </div>
          <div className="border-b border-border/70">
            {faq.map((item) => (
              <details
                key={item.question}
                className="group/faq border-t border-border/70"
              >
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-0.5 py-3.5 text-[15px] font-semibold marker:content-none focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                  {item.question}
                  <ChevronRight
                    aria-hidden="true"
                    className="h-4 w-4 shrink-0 text-muted-foreground transition-transform group-open/faq:rotate-90"
                  />
                </summary>
                <p className="max-w-[68ch] px-0.5 pb-4 text-[14.5px] leading-relaxed text-muted-foreground">
                  {item.answer}
                </p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <section className="py-16 sm:py-20" aria-labelledby="contribute">
        <div className="max-w-6xl mx-auto grid grid-cols-1 gap-6 px-4 sm:px-6 lg:grid-cols-[minmax(0,3fr)_minmax(0,7fr)] lg:gap-12">
          <h2
            id="contribute"
            className="text-lg font-semibold tracking-tight text-foreground"
          >
            {t("missing")}
          </h2>
          <div>
            <p className="max-w-[62ch] leading-relaxed text-muted-foreground">
              {t("missingBody")}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
              <Button asChild variant="outline">
                <a
                  href={`https://github.com/${APP_REPO}/issues/new?template=detector.md`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {t("propose")}
                </a>
              </Button>
              <Link
                href="/docs/contributing"
                className="-my-1.5 inline-flex items-center gap-1.5 rounded-sm py-1.5 text-sm font-medium text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("howBuilt")}
                <ChevronRight aria-hidden="true" className="h-4 w-4" />
              </Link>
            </div>
          </div>
        </div>
      </section>

      <ScanCta
        heading={t("index.ctaTitle")}
        body={t("index.ctaBody", { app: APP_NAME })}
        demoLabel={t("ctaDemo")}
        docsLabel={t("ctaDocs")}
      />
    </SeoPageShell>
  );
}
