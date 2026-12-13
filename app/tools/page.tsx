import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { getTranslations } from "next-intl/server";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  SoftwareStructuredData,
} from "@/components/seo/structured-data";
import { SeoPageShell, Breadcrumbs, ScanCta } from "@/lib/seo/seo-ui";
import { APP_NAME } from "@/lib/config/constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";

export const metadata: Metadata = pageMetadata({
  title: "Free Online Security Tools, No Signup",
  description: `Free security tools from ${APP_NAME}, no signup: scan an API online, follow a link's real redirect chain, and audit a URL's security headers.`,
  path: "/tools",
  keywords: [
    "free security tools",
    "online vulnerability scanner",
    "free website security checker",
    "url security scanner online",
  ],
});

const TOOLS = [
  {
    href: "/tools/api-scanner",
    name: "apiName",
    tagline: "apiTagline",
    body: "apiBody",
  },
  {
    href: "/tools/link-checker",
    name: "linkName",
    tagline: "linkTagline",
    body: "linkBody",
  },
] as const;

export default async function ToolsIndexPage() {
  const nonce = (await headers()).get("x-nonce") ?? "";
  const t = await getTranslations("marketing.tools");
  // The structured data stays English, like the page's head: it describes the
  // URL to a crawler, and a crawler is always served English.
  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Tools", path: "/tools" },
  ];
  const visibleBreadcrumb = [
    { name: t("crumbHome"), path: "/" },
    { name: t("crumbTools"), path: "/tools" },
  ];

  return (
    <SeoPageShell>
      <BreadcrumbStructuredData items={breadcrumb} nonce={nonce} />
      <SoftwareStructuredData nonce={nonce} />

      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <Breadcrumbs items={visibleBreadcrumb} />

        <header className="max-w-2xl">
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance">
            {t("index.title")}
          </h1>
          <p className="mt-4 text-base sm:text-lg text-muted-foreground leading-relaxed">
            {t("index.lede", { app: APP_NAME })}
          </p>
        </header>

        <div className="mt-10 grid gap-4">
          {TOOLS.map((tool) => (
            <Link
              key={tool.href}
              href={tool.href}
              className={cn(
                "group rounded-xl border border-border bg-card p-5 sm:p-6 hover:border-primary/40 transition-colors",
                focus.ring,
              )}
            >
              <div className="flex items-center justify-between gap-4">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold tracking-tight text-foreground group-hover:text-primary transition-colors">
                    {t(`index.${tool.name}`)}
                  </h2>
                  {/* text-primary, not text-primary/80: globals.css routes
                      the bare `.text-primary` utility at --primary-text,
                      which is the AA-safe tone, but an opacity variant
                      compiles to its own class and so falls back to raw
                      --primary at 80% -- about 1.9:1 on the light theme. */}
                  <p className="text-sm text-primary mt-0.5">
                    {t(`index.${tool.tagline}`)}
                  </p>
                </div>
                <ArrowRight className="h-4 w-4 text-muted-foreground group-hover:text-primary transition-colors shrink-0" />
              </div>
              <p className="mt-3 text-sm text-muted-foreground leading-relaxed">
                {t(`index.${tool.body}`)}
              </p>
            </Link>
          ))}
        </div>

        <p className="mt-8 text-sm text-muted-foreground">
          {t.rich("index.more", {
            app: APP_NAME,
            link: (chunks) => (
              <Link
                href="/checks"
                // An inline box: the vertical padding grows the tappable area
                // to 24px without moving a line of the sentence, and the link
                // can still wrap with it.
                className={cn(
                  "rounded-sm py-1.5 text-primary hover:underline",
                  focus.ring,
                )}
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      </div>

      <ScanCta heading={t("index.ctaHeading")} body={t("index.ctaBody")} />
    </SeoPageShell>
  );
}
