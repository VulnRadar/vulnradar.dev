import type { Metadata } from "next";
import { headers } from "next/headers";
import { getLocale, getTranslations } from "next-intl/server";
import { APP_NAME, ROUTES } from "@/lib/config/constants";
import { pageMetadata } from "@/lib/seo/metadata";
import { checkPageHref } from "@/lib/seo/check-page-href";
import { GRADE_RULES, GRADE_RULES_VERSION } from "@/lib/scanner/grade-rules";
import { InlineLink } from "@/components/shared/inline-link";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import {
  BreadcrumbStructuredData,
  WebPageStructuredData,
} from "@/components/seo/structured-data";

const TITLE = `The ${APP_NAME} Baseline: How a Site Is Graded`;
const DESCRIPTION = `The ${GRADE_RULES.length} rules behind every ${APP_NAME} grade, from F to A+: what each one asks, which checks test it and where it comes from.`;

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: ROUTES.BASELINE,
});

const STEPS = ["D", "C", "B", "A", "A+"] as const;
const NOTES = ["sure", "unfinished", "outside", "optIn"] as const;

/** The rule texts, which /docs/results already has in every language. */
async function ruleTexts(locale: string): Promise<Record<string, string>> {
  if (locale === "en") return {};
  return (await import(`@/lib/docs/translations/${locale}/results.json`))
    .default;
}

/** The fix guides of the checks that test a rule, each page once. */
function guidesOf(checks: readonly string[]): [string, string][] {
  const pages = new Map<string, string>();
  for (const id of checks) {
    const href = checkPageHref(id);
    if (href) pages.set(href, href.slice(ROUTES.CHECKS.length + 1));
  }
  return [...pages];
}

export default async function BaselinePage() {
  const t = await getTranslations("baseline");
  const tr = await getTranslations("result");
  const texts = await ruleTexts(await getLocale());
  const nonce = (await headers()).get("x-nonce") ?? "";

  return (
    <PublicPageShell maxWidth="max-w-5xl" padding="py-10 sm:py-16">
      <WebPageStructuredData
        path={ROUTES.BASELINE}
        name={TITLE}
        description={DESCRIPTION}
        nonce={nonce}
      />
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Baseline", path: ROUTES.BASELINE },
        ]}
        nonce={nonce}
      />
      <p className="mb-3 text-sm text-muted-foreground">
        {t("version", { version: GRADE_RULES_VERSION })}
      </p>
      <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
        {t("title", { app: APP_NAME })}
      </h1>
      <p className="max-w-2xl leading-relaxed text-muted-foreground">
        {t("intro", { count: GRADE_RULES.length })}
      </p>
      <ul className="mt-6 max-w-2xl list-disc space-y-2 pl-5 leading-relaxed text-muted-foreground">
        {NOTES.map((id) => (
          <li key={id}>{t(`notes.${id}`)}</li>
        ))}
      </ul>

      <ol className="mt-10 sm:mt-14">
        {STEPS.map((step) => {
          const rules = GRADE_RULES.filter((rule) => rule.opens === step);
          return (
            <li
              key={step}
              className="grid gap-6 border-t border-border/50 py-10 sm:py-12 md:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] md:gap-12"
            >
              <div className="md:sticky md:top-24 md:self-start">
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3 text-balance">
                  {t("step", { grade: step })}
                </h2>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {t(step === "D" ? "stepFirst" : "stepNext", {
                    count: rules.length,
                  })}
                </p>
              </div>
              <div className="space-y-8">
                {rules.map((rule) => {
                  const guides = guidesOf(rule.checks);
                  return (
                    <section key={rule.id} id={rule.id.toLowerCase()}>
                      <h3 className="font-medium text-foreground">
                        <span className="mr-2 font-mono text-sm text-muted-foreground">
                          {rule.id}
                        </span>
                        {tr(`gradeRule${rule.id}`)}
                      </h3>
                      <p className="mt-1 leading-relaxed text-muted-foreground">
                        {texts[rule.text] ?? rule.text}
                      </p>
                      <p className="mt-2 text-sm text-muted-foreground">
                        {t("basedOn", { sources: rule.basedOn })}
                      </p>
                      {guides.length > 0 && (
                        <details className="mt-1 text-sm">
                          <summary className="-ml-1 inline-flex min-h-6 cursor-pointer items-center rounded-sm px-1 text-foreground">
                            {t("guides", { count: guides.length })}
                          </summary>
                          <ul className="mt-2 flex flex-wrap gap-x-4">
                            {guides.map(([href, id]) => (
                              <li key={href}>
                                <InlineLink
                                  href={href}
                                  className="block break-all py-1 font-mono text-xs"
                                >
                                  {id}
                                </InlineLink>
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </section>
                  );
                })}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="grid gap-10 border-t border-border/50 pt-10 sm:pt-12 md:grid-cols-2 md:gap-12">
        <section>
          <h2 className="text-lg font-semibold tracking-tight text-foreground mb-4">
            {t("limits.heading")}
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            {t("limits.body")}
          </p>
        </section>
        <section>
          <h2 className="text-lg font-semibold tracking-tight text-foreground mb-4">
            {t("reuse.heading")}
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            {t.rich("reuse.body", {
              app: APP_NAME,
              license: (chunks) => (
                <InlineLink
                  href="https://creativecommons.org/licenses/by/4.0/"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  {chunks}
                </InlineLink>
              ),
              contact: (chunks) => (
                <InlineLink href={ROUTES.CONTACT}>{chunks}</InlineLink>
              ),
            })}
          </p>
        </section>
      </div>
    </PublicPageShell>
  );
}
