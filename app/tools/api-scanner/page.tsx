import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getLocale, getTranslations } from "next-intl/server";
import { checkText, loadCheckWords } from "@/lib/i18n/check-text/load";
import { getSeverityLabel } from "@/lib/i18n/server";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  SoftwareStructuredData,
} from "@/components/seo/structured-data";
import {
  SeoPageShell,
  SeverityPill,
  Breadcrumbs,
  ScanCta,
  SeoFaq,
} from "@/lib/seo/seo-ui";
import { getChecksInCategory } from "@/lib/seo/checks-content";
import { APP_NAME } from "@/lib/config/constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { getFeaturedApiChecks } from "./featured-checks";

const API_CHECKS = getChecksInCategory("api");

export const metadata: Metadata = pageMetadata({
  title: "Online API Security Scanner, No Agent",
  description: `Scan an API online with ${APP_NAME}: CORS policy, rate-limit headers, GraphQL introspection, and exposed OpenAPI docs. No agent, just paste the URL.`,
  path: "/tools/api-scanner",
  keywords: [
    "api scanner online",
    "api security scanner",
    "scan api for vulnerabilities",
    "cors misconfiguration checker",
    "graphql introspection scanner",
    "rest api security testing",
  ],
});

const FAQ_IDS = ["install", "kinds", "graphql"] as const;
const HIGHLIGHTS = ["cors", "rate", "graphql", "openapi"] as const;

export default async function ApiScannerPage() {
  const nonce = (await headers()).get("x-nonce") ?? "";
  const [t, severityLabel, words] = await Promise.all([
    getTranslations("marketing.tools"),
    getSeverityLabel(),
    getLocale().then(loadCheckWords),
  ]);
  // Structured data stays English, like the page's head.
  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Tools", path: "/tools" },
    { name: "API Scanner", path: "/tools/api-scanner" },
  ];
  const visibleBreadcrumb = [
    { name: t("crumbHome"), path: "/" },
    { name: t("crumbTools"), path: "/tools" },
    { name: t("crumbApi"), path: "/tools/api-scanner" },
  ];
  const featured = getFeaturedApiChecks();
  const faq = FAQ_IDS.map((id) => ({
    question: t(`api.faq.${id}.q`),
    // The first answer was "runs the checks from the browser" once, which said
    // the opposite of what the product does: the request leaves our servers,
    // so what comes back is what an unauthenticated stranger sees.
    answer: t(`api.faq.${id}.a`),
  }));

  return (
    <SeoPageShell>
      <BreadcrumbStructuredData items={breadcrumb} nonce={nonce} />
      <SoftwareStructuredData nonce={nonce} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <Breadcrumbs items={visibleBreadcrumb} />

        <div className="grid lg:grid-cols-[1.1fr_0.9fr] gap-8 lg:gap-12 items-start">
          <header>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance">
              {t("api.title")}
            </h1>
            <p className="mt-4 text-base sm:text-lg text-muted-foreground leading-relaxed">
              {t("api.lede", { app: APP_NAME })}
            </p>
          </header>

          <ul className="rounded-xl border border-border bg-card p-5 space-y-2.5">
            {HIGHLIGHTS.map((id) => (
              <li
                key={id}
                className="text-sm text-foreground/90 leading-relaxed flex gap-2.5"
              >
                <span className="text-primary" aria-hidden="true">
                  &bull;
                </span>
                {t(`api.${id}`)}
              </li>
            ))}
          </ul>
        </div>

        <section className="mt-12" aria-labelledby="checks">
          <h2
            id="checks"
            className="text-lg font-semibold tracking-tight text-foreground mb-2"
          >
            {t("api.checksHeading", { count: featured.length })}
          </h2>
          <p className="text-sm text-muted-foreground mb-4">
            {t.rich("api.checksLead", {
              count: API_CHECKS.length,
              link: (chunks) => (
                <Link
                  href="/checks/category/api"
                  // Inline box: the padding grows the tappable area without
                  // moving a line of the sentence.
                  className={cn(
                    "rounded-sm py-1.5 text-primary underline",
                    focus.ring,
                  )}
                >
                  {chunks}
                </Link>
              ),
            })}
          </p>
          <ul className="divide-y divide-border/50 border-y border-border/50">
            {featured.map((c) => (
              <li key={c.id}>
                <Link
                  href={`/checks/${c.id}`}
                  className={cn(
                    "group flex items-start gap-3 py-3 hover:bg-muted/30 -mx-2 px-2 rounded-md transition-colors",
                    focus.ring,
                  )}
                >
                  <SeverityPill
                    severity={c.severity}
                    size="sm"
                    label={severityLabel(c.severity)}
                    className="shrink-0"
                  />
                  <span className="min-w-0">
                    <span className="block font-medium text-foreground group-hover:text-primary transition-colors">
                      {checkText(words, c.title)}
                    </span>
                    <span className="block text-sm text-muted-foreground leading-relaxed line-clamp-2">
                      {checkText(words, c.description)}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>

        <SeoFaq items={faq} heading={t("api.faqHeading")} />
      </div>

      <ScanCta
        heading={t("api.ctaHeading")}
        body={t("api.ctaBody", { app: APP_NAME })}
      />
    </SeoPageShell>
  );
}
