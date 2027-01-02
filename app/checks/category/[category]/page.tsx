import type { Metadata } from "next";
import { notFound } from "next/navigation";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { checkText, loadCheckWords } from "@/lib/i18n/check-text/load";
import { pageMetadata, clampText } from "@/lib/seo/metadata";
import { SEVERITY_ORDER } from "@/lib/config/client-constants";
import { BreadcrumbStructuredData } from "@/components/seo/structured-data";
import {
  SeoPageShell,
  SeverityPill,
  Breadcrumbs,
  ScanCta,
  SeoFaq,
} from "@/lib/seo/seo-ui";
import {
  SEO_CATEGORIES,
  getChecksInCategory,
  getCategoryLabel,
  getCategorySeo,
} from "@/lib/seo/checks-content";
import type { Category } from "@/lib/scanner/types";
import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { getSeverityLabel } from "@/lib/i18n/server";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";

export const dynamicParams = true;

export function generateStaticParams() {
  return SEO_CATEGORIES.map((category) => ({ category }));
}

const VALID = new Set<string>(SEO_CATEGORIES);

export async function generateMetadata({
  params,
}: {
  params: Promise<{ category: string }>;
}): Promise<Metadata> {
  const { category } = await params;
  if (!VALID.has(category)) {
    return pageMetadata({
      title: "Category not found",
      description: "This check category does not exist.",
      path: `/checks/category/${category}`,
      noIndex: true,
    });
  }
  const cat = category as Category;
  const seo = getCategorySeo(cat);
  const count = getChecksInCategory(cat).length;
  return pageMetadata({
    title: seo.heading,
    // The count leads, because it is the only thing that differentiates this
    // snippet from the intro copy already on the page. It used to be appended
    // AFTER the intro and then clamped to 155, which deleted it again on 17 of
    // the 18 categories (the intros are 130 to 160 characters on their own, so
    // a 39-character suffix could never survive the clamp). Now the intro is
    // the part that clamps, and the full intro still renders on the page.
    description: clampText(
      `${count} ${getCategoryLabel(cat).replace(/\b[A-Z][a-z]+/g, (word) => word.toLowerCase())} checks, each with fix steps and code. ${seo.intro}`,
    ),
    path: `/checks/category/${cat}`,
    keywords: seo.keywords,
  });
}

export default async function CategoryPage({
  params,
}: {
  params: Promise<{ category: string }>;
}) {
  const { category } = await params;
  if (!VALID.has(category)) notFound();

  const cat = category as Category;
  const seo = getCategorySeo(cat);
  const [t, tCategory, severityLabel, locale] = await Promise.all([
    getTranslations("checks"),
    getTranslations("landing.categories.items"),
    getSeverityLabel(),
    getLocale(),
  ]);
  const words = await loadCheckWords(locale);
  const label = tCategory(`${cat}.label`);
  // English lowercases the label inside a sentence; other languages quote it.
  const categoryName = locale === "en" ? label.toLowerCase() : label;
  const checks = getChecksInCategory(cat);

  const bySeverity = SEVERITY_ORDER.map((sev) => ({
    sev,
    items: checks.filter((c) => c.severity === sev),
  })).filter((g) => g.items.length > 0);

  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Checks", path: "/checks" },
    { name: getCategoryLabel(cat), path: `/checks/category/${cat}` },
  ];
  const trail = [
    { name: t("home"), path: "/" },
    { name: t("checks"), path: "/checks" },
    { name: label, path: `/checks/category/${cat}` },
  ];

  const faq = [
    {
      question: t("category.whatQ", { category: label }),
      // Not the blurb as well. That describes what a scan limited to this
      // category runs, which for ssl, tls and dns is not the same list as the
      // pages here, so the answer contradicted itself.
      answer: checkText(words, seo.intro),
    },
    {
      question: t("category.howManyQ", { category: categoryName }),
      answer: t("category.howManyA", {
        app: APP_NAME,
        count: checks.length,
        severities: bySeverity
          .map((g) => (locale === "en" ? g.sev : severityLabel(g.sev)))
          .join(t("detail.listComma")),
      }),
    },
    {
      question: t("category.installQ", { category: categoryName }),
      // Was "the scanner runs from the browser or the REST API. There is no
      // agent, appliance, or extension to install." Both halves were wrong in a
      // way the landing FAQ already gets right: the scan runs on our servers,
      // not in the visitor's browser, which is the whole point of the product,
      // and a browser extension does exist. It is optional, which is a
      // different claim from it not existing.
      answer: t("category.installA"),
    },
  ];

  return (
    <SeoPageShell>
      <BreadcrumbStructuredData items={breadcrumb} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <Breadcrumbs items={trail} label={t("breadcrumb")} />

        <header className="max-w-3xl">
          <span className="inline-flex items-center rounded-full border border-primary/30 bg-primary/5 px-2.5 py-0.5 text-xs font-medium text-primary mb-3">
            {label} · {t("category.count", { count: checks.length })}
          </span>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance">
            {checkText(words, seo.heading)}
          </h1>
          <p className="mt-4 text-base sm:text-lg text-muted-foreground leading-relaxed">
            {checkText(words, seo.intro)}
          </p>
        </header>

        {/* Severity distribution as an inline stat bar, not four cards. */}
        <div className="mt-6 flex flex-wrap gap-x-5 gap-y-2 text-sm border-t border-border/40 pt-4">
          {bySeverity.map((g) => (
            <span key={g.sev} className="inline-flex items-center gap-1.5">
              <SeverityPill
                severity={g.sev}
                size="sm"
                label={severityLabel(g.sev)}
              />
              <span className="text-muted-foreground tabular-nums">
                {g.items.length}
              </span>
            </span>
          ))}
        </div>

        {/* The list is already grouped by severity, so a severity pill on
            every row restated its own heading forty times over and left a
            phone about 263px for titles that are frequently one unbreakable
            identifier. The severity is said once per group, in the product's
            real severity colour, and carried down the group by a tinted rail;
            the rows get the width back. */}
        <section className="mt-10 space-y-8">
          {bySeverity.map((group) => (
            <div key={group.sev}>
              <h2 className="mb-3 flex items-baseline gap-2.5">
                <SeverityPill
                  severity={group.sev}
                  label={severityLabel(group.sev)}
                />
                <span className="text-sm text-muted-foreground tabular-nums">
                  {t("category.count", { count: group.items.length })}
                </span>
              </h2>
              <div
                className="border-l-2 pl-4 sm:pl-5"
                style={{
                  borderColor: `hsl(var(--severity-${group.sev}) / 0.45)`,
                }}
              >
                <ul className="divide-y divide-border/50">
                  {group.items.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={`/checks/${c.id}`}
                        className={cn(
                          "group -mx-2 flex flex-col gap-0.5 rounded-md px-2 py-3 transition-colors hover:bg-muted/30",
                          focus.ring,
                        )}
                      >
                        {/* wrap-break-word: some check titles are a single
                            unbreakable identifier that line breaking will not
                            break, and text-balance cannot break a word. */}
                        <span className="font-medium text-foreground transition-colors group-hover:text-primary wrap-break-word">
                          {checkText(words, c.title)}
                        </span>
                        <span className="line-clamp-2 text-sm leading-relaxed text-muted-foreground">
                          {checkText(words, c.description)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          ))}
        </section>

        <SeoFaq
          items={faq}
          heading={t("category.about", { category: label })}
        />

        <p className="mt-10 text-sm">
          <Link
            href="/checks"
            // text-sm leaves the bare link 20px tall. The padding is on the
            // link and the negative margin gives the row its height back.
            className={cn(
              "-my-1.5 inline-block rounded-sm py-1.5 text-primary hover:underline",
              focus.ring,
            )}
          >
            {t("category.back")}
          </Link>
        </p>
      </div>

      {cat === "active-probes" ? (
        <ScanCta
          heading={t("category.probeCtaTitle")}
          body={t("category.probeCtaBody", { count: checks.length })}
          action={{ href: ROUTES.ATTACK_SURFACE, label: t("verify") }}
          demoLabel={t("ctaDemo")}
          docsLabel={t("ctaDocs")}
        />
      ) : (
        <ScanCta
          heading={t("category.ctaTitle", { category: categoryName })}
          body={t("category.ctaBody", { app: APP_NAME, count: checks.length })}
          demoLabel={t("ctaDemo")}
          docsLabel={t("ctaDocs")}
        />
      )}
    </SeoPageShell>
  );
}
