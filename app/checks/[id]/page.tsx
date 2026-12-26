import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { CheckGuideTranslate } from "@/components/scanner/check-guide-translate";
import { DEFAULT_LOCALE, isLocale } from "@/lib/i18n/config";
import { checkText, loadCheckWords } from "@/lib/i18n/check-text/load";
import { getCheckDef } from "@/lib/scanner/registry";
import { pageMetadata, clampText } from "@/lib/seo/metadata";
import {
  buildCheckTitle,
  buildCheckDescription,
  isGeneratedFiller,
} from "@/lib/seo/check-meta";
import { getCheckSeeAlso } from "@/lib/seo/check-see-also";
import { checkOgImagePath } from "@/app/_og/check-card";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import { CodeBlock, InlineCode } from "@/components/docs/docs-code-block";
import {
  SeoPageShell,
  SeverityPill,
  ScanCta,
  SeoFaq,
  ContributeCheckCta,
} from "@/lib/seo/seo-ui";
import {
  getAllChecks,
  getCheckById,
  getRelatedChecks,
  getCategoryLabel,
  getCategorySeo,
  type SeoCheck,
} from "@/lib/seo/checks-content";
import {
  getCheckEmission,
  type CheckEmission,
} from "@/lib/scanner/check-emission";
import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { getSeverityLabel } from "@/lib/i18n/server";

import { cweRef, owaspRef } from "@/lib/scanner/finding-display";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { pageDate } from "@/lib/seo/page-dates";

// The root layout reads headers() for its CSP nonce, so the whole app already
// renders per-request. This page itself reads no request state: its JSON-LD
// blocks are application/ld+json, which the browser never executes, so CSP
// does not apply to them and they need no nonce (the layout's Organization
// block has never carried one). generateStaticParams still declares the valid id space;
// dynamicParams stays true so an unknown id 404s cleanly instead of erroring.
export const dynamicParams = true;

export function generateStaticParams() {
  return getAllChecks().map((c) => ({ id: c.id }));
}

function checkPath(id: string) {
  return `/checks/${id}`;
}

function isActiveProbe(check: SeoCheck) {
  return check.category === "active-probes";
}

export async function generateMetadata({
  params,
}: {
  params: Promise<{ id: string }>;
}): Promise<Metadata> {
  const { id } = await params;
  const check = getCheckById(id);
  if (!check) {
    return pageMetadata({
      title: "Check not found",
      description: "This security check does not exist.",
      path: checkPath(id),
      noIndex: true,
    });
  }
  return pageMetadata({
    title: buildCheckTitle(check),
    description: buildCheckDescription(check),
    path: checkPath(check.id),
    type: "article",
    // Named explicitly rather than left to Next's opengraph-image file
    // convention: pageMetadata always sets openGraph.images, and an explicit
    // value wins over the convention, so without this every check page would
    // keep unfurling with the site-wide marketing card.
    image: checkOgImagePath(check),
    keywords: [
      `how to fix ${check.title.toLowerCase()}`,
      check.title.toLowerCase(),
      `${check.severity} vulnerability`,
      ...getCategorySeo(check.category).keywords.slice(0, 2),
      ...(check.cwe ? [check.cwe.toLowerCase()] : []),
    ],
  });
}

// The FAQ used to restate three blocks of the page body verbatim: the
// description, fixSteps.join(" ") and riskImpact all render higher up the same
// page, so the section (and the FAQPage structured data built from it) was a
// second copy of the article on all 749 pages. Only questions whose answer is
// NOT already on the page belong here, which today means the standards
// mapping, plus a severity answer written as a rationale rather than a repeat
// of the "Why it matters" paragraph.
// Some entries in dns.json, email.json and tls.json are write-ups for a finding
// the async layer builds in code, under an `async-<title slug>` id. Promising
// that "the check id stays the same" for those named an id no scan reports, so
// the answer names the ids a finding really carries, and an entry that matches
// nothing a scan reports gets no answer at all.
function buildFaq(
  check: SeoCheck,
  title: string,
  emission: CheckEmission,
  t: Awaited<ReturnType<typeof getTranslations<"checks">>>,
  words: { category: string; severity: string },
) {
  const items: { question: string; answer: string }[] = [
    {
      question: t("detail.severityQ", { title }),
      answer: t("detail.severityA", { app: APP_NAME, ...words }),
    },
  ];
  if (!emission.documentationOnly) {
    items.push({
      question: t("detail.autoQ", { app: APP_NAME }),
      // These submit real payloads, so the scan route refuses them without a
      // verified domain. "Yes, on every scan" was wrong on exactly the pages
      // people reach by searching for SQL injection and XSS.
      answer: isActiveProbe(check)
        ? t("detail.autoProbe", { id: check.id })
        : emission.emitted
          ? t("detail.autoId", { id: check.id })
          : t("detail.autoPrefix", {
              prefixes: emission.emittedAs.join(t("detail.listOr")),
            }),
    });
  }
  if (check.cwe || check.owasp) {
    const parts = [
      check.cwe ? t("detail.mapsCwe", { cwe: check.cwe }) : "",
      check.owasp ? t("detail.mapsOwasp", { owasp: check.owasp }) : "",
    ].filter(Boolean);
    items.push({
      question: t("detail.standardsQ", { title }),
      answer: parts.join(" "),
    });
  }
  return items;
}

const CWE_BASE = "https://cwe.mitre.org/data/definitions/";

function cweUrl(cwe: string): string | null {
  const num = cwe.replace(/[^0-9]/g, "");
  return num ? `${CWE_BASE}${num}.html` : null;
}

// One recipe for every chip in the header: the control rung of the radius
// ladder, one size, 28px tall so a link chip clears the 24px target floor.
const CHIP =
  "inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border px-2.5 text-xs font-medium text-muted-foreground";
const CHIP_HOVER =
  "transition-colors hover:border-primary/40 hover:text-foreground";

function StandardChip({
  label,
  url,
  title,
}: {
  label: string;
  url: string | null;
  title: string;
}) {
  if (!url) return <span className={CHIP}>{label}</span>;
  return (
    <a
      href={url}
      target="_blank"
      rel="noopener noreferrer nofollow"
      title={title}
      className={cn(CHIP, CHIP_HOVER, focus.ring)}
    >
      {label}
    </a>
  );
}

export default async function CheckPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const check = getCheckById(id);
  if (!check) notFound();

  const [t, tTranslation, tCategory, severityLabel, locale] = await Promise.all(
    [
      getTranslations("checks"),
      getTranslations("findingTranslation"),
      getTranslations("landing.categories.items"),
      getSeverityLabel(),
      getLocale(),
    ],
  );
  const words = await loadCheckWords(locale);
  const title = checkText(words, check.title);
  // The guide itself is translated once somebody asks for it, and then kept.
  // Imported here so that an English page never opens the database.
  const def = getCheckDef(check.id);
  const stored =
    def && isLocale(locale) && locale !== DEFAULT_LOCALE
      ? await (
          await import("@/lib/i18n/finding-translation")
        ).storedCheckGuide(def, locale)
      : null;
  const guide = stored ?? check;
  const label = tCategory(`${check.category}.label`);
  // English lowercases these inside a sentence; other languages quote them.
  const inSentence = (value: string) =>
    locale === "en" ? value.toLowerCase() : value;
  const category = inSentence(label);
  const categoryPath = `/checks/category/${check.category}`;
  const emission = getCheckEmission(check.id);
  const faq = buildFaq(check, title, emission, t, {
    category,
    severity: locale === "en" ? check.severity : severityLabel(check.severity),
  });

  const siblings = getRelatedChecks(check, 8);
  const seeAlso = getCheckSeeAlso(check);
  const mitreUrl = check.cwe ? cweUrl(check.cwe) : null;
  // 284 checks also list the MITRE page among their references, and the row
  // below prints it with a readable label.
  const references = check.references.filter((ref) => ref !== mitreUrl);

  // Search engines get the whole trail, people get the part that is not the
  // page they are already reading: the H1 names the check, so the visible
  // trail stops at its category.
  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Checks", path: "/checks" },
    { name: getCategoryLabel(check.category), path: categoryPath },
    { name: check.title, path: checkPath(check.id) },
  ];
  const visibleTrail = [
    { name: t("home"), path: "/" },
    { name: t("checks"), path: "/checks" },
    { name: label, path: categoryPath },
  ];
  const owasp = check.owasp ? owaspRef(check.owasp) : null;
  const cwe = check.cwe ? cweRef(check.cwe) : null;

  return (
    <SeoPageShell>
      <TechArticleStructuredData
        title={`How to fix: ${check.title}`}
        description={clampText(check.description, 300)}
        path={checkPath(check.id)}
        // The date the sitemap publishes for this page, so the two agree.
        dateModified={pageDate(check.id)}
      />
      <BreadcrumbStructuredData items={breadcrumb} />

      <article className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <nav aria-label={t("breadcrumb")} className="mb-6">
          <ol className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
            {visibleTrail.map((item, i) => {
              const last = i === visibleTrail.length - 1;
              return (
                // Phones keep only the parent, as a back link with a chevron.
                <li
                  key={item.path}
                  className={cn(
                    "items-center gap-1.5",
                    last ? "flex" : "hidden sm:flex",
                  )}
                >
                  <Link
                    href={item.path}
                    className={cn(
                      "-my-1.5 block rounded-sm py-1.5 transition-colors hover:text-foreground",
                      focus.ring,
                    )}
                  >
                    {last && (
                      <span aria-hidden="true" className="sm:hidden">
                        {"‹ "}
                      </span>
                    )}
                    {item.name}
                  </Link>
                  {!last && <span aria-hidden="true">/</span>}
                </li>
              );
            })}
          </ol>
        </nav>

        <div className="flex flex-wrap items-center gap-1.5 mb-4">
          <span className={cn(CHIP, "text-foreground")}>
            <span
              aria-hidden="true"
              className="size-2 rounded-full"
              style={{
                backgroundColor: `hsl(var(--severity-${check.severity}))`,
              }}
            />
            {severityLabel(check.severity)}
          </span>
          <Link
            href={categoryPath}
            className={cn(CHIP, CHIP_HOVER, focus.ring)}
          >
            {label}
          </Link>
          {check.owasp && (
            <StandardChip
              label={`OWASP ${owasp?.label ?? check.owasp}`}
              url={owasp?.url ?? null}
              title={owasp?.name ?? "OWASP Top 10"}
            />
          )}
          {check.cwe && (
            <StandardChip
              label={cwe?.label ?? check.cwe}
              url={cwe?.url ?? null}
              title="Common Weakness Enumeration"
            />
          )}
        </div>

        {/* wrap-break-word: a good number of check titles are a single
            unbreakable identifier (UnhandledPromiseRejectionWarning,
            Range.createContextualFragment, location.replace(userInput)), and
            line breaking never breaks around a dot between letters or a
            bracket. At text-3xl those run past a 343px phone, and
            text-balance only rebalances where lines fall, it cannot break a
            word. */}
        <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance wrap-break-word">
          {t("detail.howToFix", { title })}
        </h1>
        <p className="mt-4 text-base sm:text-lg text-muted-foreground leading-relaxed">
          {checkText(words, check.description)}
        </p>
        {stored ? (
          <p className="mt-4 text-xs text-muted-foreground">
            {tTranslation("translated")}
          </p>
        ) : (
          locale !== DEFAULT_LOCALE && (
            <CheckGuideTranslate checkId={check.id} />
          )
        )}

        <section className="mt-10 space-y-4" aria-labelledby="why">
          <h2
            id="why"
            className="text-lg sm:text-xl font-semibold tracking-tight border-b border-border/50 pb-2"
          >
            {t("detail.why")}
          </h2>
          <p className="text-sm sm:text-base text-foreground/90 leading-relaxed">
            {guide.riskImpact}
          </p>
          {/* Not when it repeats a paragraph already shown: 117 checks have
              an explanation identical to their description, and printed it
              twice, once at the top and again here. Nor when it is the
              generated sentence, which says nothing about this check. */}
          {check.explanation &&
            check.explanation !== check.riskImpact &&
            check.explanation !== check.description &&
            !isGeneratedFiller(check.explanation) && (
              <p className="text-sm sm:text-base text-muted-foreground leading-relaxed">
                {guide.explanation}
              </p>
            )}
        </section>

        {check.fixSteps.length > 0 && (
          <section className="mt-10 space-y-4" aria-labelledby="fix">
            <h2
              id="fix"
              className="text-lg sm:text-xl font-semibold tracking-tight border-b border-border/50 pb-2"
            >
              {t("detail.fix")}
            </h2>
            {/* A plain numbered list, the way DocsSteps draws a procedure in
                the docs: the number is text on the step's own line, not a
                badge beside it. The <ol> is what tells assistive tech the
                steps are ordered, so the visible numeral is hidden from it. */}
            <ol className="space-y-3">
              {guide.fixSteps.map((step, i) => (
                <li
                  key={i}
                  className="flex gap-3 text-sm sm:text-base leading-relaxed"
                >
                  <span
                    aria-hidden="true"
                    className="w-6 shrink-0 font-semibold text-primary tabular-nums"
                  >
                    {i + 1}.
                  </span>
                  <span className="text-foreground/90">{step}</span>
                </li>
              ))}
            </ol>
          </section>
        )}

        {check.codeExamples.length > 0 && (
          <section className="mt-10 space-y-4" aria-labelledby="examples">
            <h2
              id="examples"
              className="text-lg sm:text-xl font-semibold tracking-tight border-b border-border/50 pb-2"
            >
              {t("detail.code")}
            </h2>
            <div className="space-y-5">
              {check.codeExamples.map((ex, i) => (
                <div key={i} className="space-y-2">
                  <p className="text-sm font-medium text-foreground">
                    {ex.label}
                  </p>
                  <CodeBlock code={ex.code} language={ex.language} />
                </div>
              ))}
            </div>
          </section>
        )}

        {check.references.length > 0 && (
          <section className="mt-10 space-y-3" aria-labelledby="refs">
            <h2
              id="refs"
              className="text-lg sm:text-xl font-semibold tracking-tight border-b border-border/50 pb-2"
            >
              {t("detail.references")}
            </h2>
            <ul className="space-y-2 text-sm">
              {references.map((ref, i) => (
                <li
                  key={i}
                  // flow-root: a plain block parent lets the link's negative
                  // margins collapse out through it and into space-y-2, which
                  // spaced the rows 34px apart instead of the 28px they were.
                  className="flow-root"
                >
                  <a
                    href={ref}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    // A 20px line in a space-y-2 list: the padding makes the
                    // target 32px and the negative margin leaves the list's
                    // rhythm as it was.
                    className="-my-1.5 block rounded-sm py-1.5 text-primary hover:underline wrap-break-word focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {ref}
                  </a>
                </li>
              ))}
              {mitreUrl && (
                <li className="flow-root">
                  <a
                    href={mitreUrl}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="-my-1.5 block rounded-sm py-1.5 text-primary hover:underline wrap-break-word focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {t("detail.atMitre", { cwe: check.cwe ?? "" })}
                  </a>
                </li>
              )}
            </ul>
          </section>
        )}

        <p className="mt-10 text-sm text-muted-foreground">
          {isActiveProbe(check)
            ? t.rich("detail.probeNote", {
                id: check.id,
                link: (chunks) => (
                  <Link
                    href={ROUTES.ATTACK_SURFACE}
                    // Inline box: the padding grows the target without moving
                    // a line of the sentence.
                    className="rounded-sm py-1.5 text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {chunks}
                  </Link>
                ),
                code: (chunks) => <InlineCode>{chunks}</InlineCode>,
              })
            : emission.emitted
              ? t.rich("detail.detected", {
                  app: APP_NAME,
                  id: check.id,
                  code: (chunks) => <InlineCode>{chunks}</InlineCode>,
                })
              : emission.emittedAs.length > 0
                ? t.rich("detail.detectedPrefix", {
                    app: APP_NAME,
                    prefixes: () => (
                      <>
                        {emission.emittedAs.map((prefix, i) => (
                          <span key={prefix}>
                            {i > 0 &&
                              (i === emission.emittedAs.length - 1
                                ? t("detail.listOr")
                                : t("detail.listComma"))}
                            <InlineCode>{prefix}</InlineCode>
                          </span>
                        ))}
                      </>
                    ),
                  })
                : t.rich("detail.referenceOnly", {
                    id: check.id,
                    code: (chunks) => <InlineCode>{chunks}</InlineCode>,
                  })}
        </p>

        {seeAlso.merged.length > 0 && (
          <section className="mt-10 space-y-3" aria-labelledby="merged">
            <h2
              id="merged"
              className="text-lg sm:text-xl font-semibold tracking-tight border-b border-border/50 pb-2"
            >
              {t("detail.merged")}
            </h2>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {t("detail.mergedBody")}
            </p>
            <ul className="space-y-2 text-sm">
              {seeAlso.merged.map((sibling) => (
                <li key={sibling.id} className="flow-root">
                  {sibling.check ? (
                    <Link
                      href={checkPath(sibling.id)}
                      className="-my-1.5 block rounded-sm py-1.5 text-primary hover:underline wrap-break-word focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    >
                      {checkText(words, sibling.check.title)}
                    </Link>
                  ) : (
                    <InlineCode>{sibling.id}</InlineCode>
                  )}
                </li>
              ))}
            </ul>
          </section>
        )}

        {seeAlso.related.length > 0 && (
          <section className="mt-10 space-y-3" aria-labelledby="separate">
            <h2
              id="separate"
              className="text-lg sm:text-xl font-semibold tracking-tight border-b border-border/50 pb-2"
            >
              {t("detail.related")}
            </h2>
            <p className="text-sm text-muted-foreground leading-relaxed">
              {t("detail.relatedBody")}
            </p>
            <ul className="space-y-2 text-sm">
              {seeAlso.related.map((c) => (
                <li key={c.id} className="flow-root">
                  <Link
                    href={checkPath(c.id)}
                    className="-my-1.5 block rounded-sm py-1.5 text-primary hover:underline wrap-break-word focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {checkText(words, c.title)}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}

        {siblings.length > 0 && (
          <section className="mt-10 space-y-3" aria-labelledby="related">
            <h2
              id="related"
              className="text-lg sm:text-xl font-semibold tracking-tight border-b border-border/50 pb-2"
            >
              {t("detail.more", { category })}
            </h2>
            <ul className="grid sm:grid-cols-2 gap-x-6 gap-y-2 text-sm">
              {siblings.map((c) => (
                <li
                  key={c.id}
                  // items-start and no truncate, same as the /checks index: a
                  // check title is catalogue copy, and clipping it at the
                  // ~195px a phone gives this row destroys the only thing the
                  // row says.
                  className="flex items-start gap-2 min-w-0"
                >
                  <SeverityPill
                    severity={c.severity}
                    size="sm"
                    className="shrink-0"
                    label={severityLabel(c.severity)}
                  />
                  <Link
                    href={checkPath(c.id)}
                    // The negative margin keeps the row, and the severity pill
                    // beside it, where they were: the padding only grows the
                    // target from 20px to 32px.
                    className="-my-1.5 block rounded-sm py-1.5 text-muted-foreground hover:text-foreground transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {checkText(words, c.title)}
                  </Link>
                </li>
              ))}
            </ul>
            <p className="pt-1">
              <Link
                href={categoryPath}
                className="-my-1.5 inline-block rounded-sm py-1.5 text-sm text-primary hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {t("detail.seeEvery", { category })}
              </Link>
            </p>
          </section>
        )}

        {/* Rendered, not just marked up. buildFaq deliberately holds only
            questions whose answers are NOT elsewhere on the page, which is
            what makes this section worth reading and what made publishing it
            as invisible FAQPage markup wrong. */}
        <SeoFaq items={faq} heading={t("detail.questions")} />

        <ContributeCheckCta
          className="mt-12"
          text={{
            heading: t("missing"),
            body: t("missingBody"),
            propose: t("propose"),
            howBuilt: t("howBuilt"),
          }}
        />
      </article>

      {isActiveProbe(check) ? (
        <ScanCta
          heading={t("detail.probeTitle", { title: inSentence(title) })}
          body={t("detail.probeBody")}
          action={{ href: ROUTES.ATTACK_SURFACE, label: t("verify") }}
          demoLabel={t("ctaDemo")}
          docsLabel={t("ctaDocs")}
        />
      ) : (
        <ScanCta
          heading={t("detail.scanTitle", { title: inSentence(title) })}
          body={t("detail.scanBody", { app: APP_NAME })}
          demoLabel={t("ctaDemo")}
          docsLabel={t("ctaDocs")}
        />
      )}
    </SeoPageShell>
  );
}
