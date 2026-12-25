import type { Metadata } from "next";
import { headers } from "next/headers";
import { getTranslations } from "next-intl/server";
import { APP_NAME, ROUTES, SEO_GITHUB_URL } from "@/lib/config/constants";
import { pageMetadata } from "@/lib/seo/metadata";
import { ROADMAP_RELEASES } from "@/components/roadmap/releases";
import { InlineLink } from "@/components/shared/inline-link";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import {
  BreadcrumbStructuredData,
  WebPageStructuredData,
} from "@/components/seo/structured-data";
import { cn } from "@/lib/ui/utils";

const TITLE = "Roadmap: What We're Building Next";
const DESCRIPTION = `What is planned for the next releases of ${APP_NAME}: deeper scanning, alerts when your site changes, and tools for agencies.`;

export const metadata: Metadata = pageMetadata({
  title: TITLE,
  description: DESCRIPTION,
  path: ROUTES.ROADMAP,
});

const PROMISES = ["checks", "outside", "honest"] as const;

export default async function RoadmapPage() {
  const t = await getTranslations("roadmap");
  const nonce = (await headers()).get("x-nonce") ?? "";

  return (
    <PublicPageShell maxWidth="max-w-5xl" padding="py-10 sm:py-16">
      <WebPageStructuredData
        path={ROUTES.ROADMAP}
        name={TITLE}
        description={DESCRIPTION}
        nonce={nonce}
      />
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Roadmap", path: ROUTES.ROADMAP },
        ]}
        nonce={nonce}
      />
      <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight mb-5 text-balance">
        {t("title")}
      </h1>
      <p className="max-w-2xl leading-relaxed text-muted-foreground">
        {t.rich("intro", {
          app: APP_NAME,
          changelog: (chunks) => (
            <InlineLink href={ROUTES.CHANGELOG}>{chunks}</InlineLink>
          ),
        })}
      </p>

      <ol className="mt-10 sm:mt-14">
        {ROADMAP_RELEASES.map(({ version, key, status, items }) => (
          <li
            key={key}
            className="grid gap-6 border-t border-border/50 py-10 sm:py-12 md:grid-cols-[minmax(0,17rem)_minmax(0,1fr)] md:gap-12"
          >
            <div className="md:sticky md:top-24 md:self-start">
              <p className="mb-3 flex items-center gap-2 text-sm text-muted-foreground">
                <span
                  aria-hidden="true"
                  className={cn(
                    "h-2 w-2 rounded-full",
                    status === "building"
                      ? "bg-primary"
                      : "border border-muted-foreground",
                  )}
                />
                <span className="font-mono text-foreground">{version}</span>
                <span>{t(`status.${status}`)}</span>
              </p>
              <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3 text-balance">
                {t(`releases.${key}.title`)}
              </h2>
              <p className="text-sm leading-relaxed text-muted-foreground">
                {t(`releases.${key}.summary`)}
              </p>
            </div>
            <dl className="space-y-6">
              {items.map((item) => (
                <div key={item}>
                  <dt className="font-medium text-foreground">
                    {t(`releases.${key}.items.${item}.title`)}
                  </dt>
                  <dd className="mt-1 leading-relaxed text-muted-foreground">
                    {t(`releases.${key}.items.${item}.body`)}
                  </dd>
                </div>
              ))}
            </dl>
          </li>
        ))}
      </ol>

      <div className="grid gap-10 border-t border-border/50 pt-10 sm:pt-12 md:grid-cols-[minmax(0,1fr)_minmax(0,17rem)] md:gap-12">
        <section>
          <h2 className="text-lg font-semibold tracking-tight text-foreground mb-4">
            {t("promises.heading")}
          </h2>
          <ul className="space-y-3 leading-relaxed text-muted-foreground">
            {PROMISES.map((id) => (
              <li key={id}>{t(`promises.${id}`)}</li>
            ))}
          </ul>
        </section>
        <section>
          <h2 className="text-lg font-semibold tracking-tight text-foreground mb-4">
            {t("feedback.heading")}
          </h2>
          <p className="leading-relaxed text-muted-foreground">
            {t.rich("feedback.body", {
              issue: (chunks) => (
                <InlineLink
                  href={`${SEO_GITHUB_URL}/issues`}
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
