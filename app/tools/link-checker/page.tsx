import type { Metadata } from "next";
import { headers } from "next/headers";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { pageMetadata } from "@/lib/seo/metadata";
import {
  BreadcrumbStructuredData,
  SoftwareStructuredData,
} from "@/components/seo/structured-data";
import { LinkCheckBox } from "@/components/tools/link-check-box";
import { SeoPageShell, Breadcrumbs, ScanCta, SeoFaq } from "@/lib/seo/seo-ui";
import { APP_NAME } from "@/lib/config/constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";

export const metadata: Metadata = pageMetadata({
  title: "Link & Redirect Checker: See Where It Goes",
  description: `See where a link really goes before you click: ${APP_NAME} follows the full redirect chain and checks headers, TLS, and reputation, even behind Cloudflare.`,
  path: "/tools/link-checker",
  keywords: [
    "cloudflare link checker",
    "link checker",
    "redirect checker",
    "url safety checker",
    "check where a link goes",
    "security header checker",
  ],
});

/** A protocol verb, the same in every language. */
const HTTP_METHOD = "GET";

const FAQ_IDS = ["cloudflare", "shortened", "free"] as const;

const LOOKS_AT = ["chain", "headers", "tls", "reputation"] as const;

/**
 * An illustrative trace, not a live one. Every host is under a reserved
 * example domain (RFC 2606) so nothing here reads as a claim about a real
 * site, which is the same rule the landing hero's response readout follows.
 *
 * This block is the page's whole subject rendered as itself: the thing a link
 * checker produces is a chain, and the page used to show four numbered
 * circles instead. The hop numbers are real information here (order is what a
 * redirect chain IS), unlike the circles they replace, which numbered a list
 * of unrelated capabilities.
 */
const CHAIN: { host: string; status: string; label: string }[] = [
  { host: "example.com/promo", status: "301", label: "moved" },
  { host: "l.example.net/r/aHR0cHM6", status: "302", label: "found" },
  { host: "click.example.org/t/9f2a", status: "302", label: "found" },
  { host: "secure-login.example.net", status: "200", label: "land" },
];

/** `severity` null means the check passed, which is coloured with the success
 *  token rather than a severity: the same rule the real report follows.
 *  `label` is a header or a service name, which stays as it is; `value` is a
 *  catalog key. */
const TRACE_FINDINGS: {
  label: string;
  value: "traceMissing" | "traceAgo" | "traceNoListing";
  severity: "high" | "medium" | null;
}[] = [
  {
    label: "strict-transport-security",
    value: "traceMissing",
    severity: "high",
  },
  { label: "certificate", value: "traceAgo", severity: "medium" },
  { label: "google web risk", value: "traceNoListing", severity: null },
];

function toneFor(severity: "high" | "medium" | null): string {
  return severity === null
    ? "hsl(var(--success))"
    : `hsl(var(--severity-${severity}))`;
}

export default async function LinkCheckerPage() {
  const nonce = (await headers()).get("x-nonce") ?? "";
  const t = await getTranslations("marketing.tools");
  // Structured data stays English, like the page's head.
  const breadcrumb = [
    { name: "Home", path: "/" },
    { name: "Tools", path: "/tools" },
    { name: "Link Checker", path: "/tools/link-checker" },
  ];
  const visibleBreadcrumb = [
    { name: t("crumbHome"), path: "/" },
    { name: t("crumbTools"), path: "/tools" },
    { name: t("crumbLink"), path: "/tools/link-checker" },
  ];
  // The certificate row names itself in words; the others are a header and a
  // service, which read the same in every language.
  const traceFindings = TRACE_FINDINGS.map((f) =>
    f.label === "certificate" ? { ...f, label: t("link.traceCert") } : f,
  );
  const faq = FAQ_IDS.map((id) => ({
    question: t(`link.faq.${id}.q`),
    answer: t(`link.faq.${id}.a`, { app: APP_NAME }),
  }));

  return (
    <SeoPageShell>
      <BreadcrumbStructuredData items={breadcrumb} nonce={nonce} />
      <SoftwareStructuredData nonce={nonce} />

      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
        <Breadcrumbs items={visibleBreadcrumb} />

        <header>
          <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-foreground text-balance">
            {t("link.title")}
          </h1>
          <p className="mt-4 text-base sm:text-lg text-muted-foreground leading-relaxed">
            {t("link.lede", { app: APP_NAME })}
          </p>
        </header>

        <LinkCheckBox />

        <figure className="mt-10">
          <div
            aria-hidden="true"
            className="select-none overflow-hidden rounded-xl border border-border bg-card font-mono text-sm"
          >
            <div className="flex items-baseline gap-2 border-b border-border/60 bg-muted/20 px-4 py-3 sm:px-5">
              <span className="shrink-0 font-semibold text-primary">
                {HTTP_METHOD}
              </span>
              <span className="min-w-0 flex-1 truncate text-foreground">
                example.com/promo
              </span>
              <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                {t("link.hops", { count: CHAIN.length })}
              </span>
            </div>

            <ol className="px-4 py-4 sm:px-5">
              {CHAIN.map((hop, i) => (
                <li
                  key={hop.host}
                  className="flex items-baseline gap-3 py-1 text-xs sm:text-sm"
                >
                  {/* Full-strength --muted-foreground throughout: the token
                      only clears AA at full strength, and an opacity variant
                      on 12px mono text does not. */}
                  <span className="w-4 shrink-0 text-muted-foreground">
                    {i === 0 ? "•" : "↳"}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-foreground">
                    {hop.host}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {hop.status}
                  </span>
                  <span className="hidden shrink-0 text-muted-foreground sm:inline">
                    {t(`link.${hop.label}`)}
                  </span>
                </li>
              ))}
            </ol>

            <div className="border-t border-border/60 px-4 py-4 sm:px-5">
              <p className="mb-2 text-[11px] uppercase tracking-wider text-muted-foreground">
                {t("link.atDestination")}
              </p>
              {traceFindings.map((f) => (
                <p
                  key={f.label}
                  // Wraps rather than clips: these labels are ours
                  // ("strict-transport-security" is 25 mono characters) and at
                  // sm:text-sm the row ran out of width before the container
                  // gained any.
                  className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 py-1 text-xs sm:text-sm"
                >
                  <span className="min-w-0 flex-1 text-muted-foreground">
                    {f.label}
                  </span>
                  <span
                    className="shrink-0 font-medium"
                    style={{ color: toneFor(f.severity) }}
                  >
                    {t(`link.${f.value}`, { count: 3 })}
                  </span>
                </p>
              ))}
            </div>
          </div>
          <figcaption className="mt-3 text-sm leading-relaxed text-muted-foreground">
            {t("link.caption")}
          </figcaption>
        </figure>

        {/* Deliberately a labelled two-column list rather than the numbered
            circles this used to be: these are four things the scan looks at
            at once, not four steps in an order, so a 1/2/3/4 badge was
            encoding a sequence that is not there. */}
        <section className="mt-12" aria-labelledby="what">
          <h2
            id="what"
            className="text-lg font-semibold tracking-tight text-foreground border-b border-border/50 pb-2"
          >
            {t("link.whatHeading")}
          </h2>
          <dl className="divide-y divide-border/50">
            {LOOKS_AT.map((id) => (
              <div
                key={id}
                className="grid grid-cols-1 gap-1 py-5 sm:grid-cols-[minmax(0,13rem)_minmax(0,1fr)] sm:gap-8"
              >
                <dt className="text-sm font-semibold text-foreground sm:pt-0.5">
                  {t(`link.${id}Title`)}
                </dt>
                <dd className="text-sm leading-relaxed text-muted-foreground">
                  {t(`link.${id}Body`)}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <p className="mt-8 text-sm text-muted-foreground">
          {t.rich("link.headerDetail", {
            headers: (chunks) => (
              <Link
                href="/checks/category/headers"
                // Inline boxes: the padding grows the tappable area without
                // moving a line of the sentence.
                className={cn(
                  "rounded-sm py-1.5 text-primary underline",
                  focus.ring,
                )}
              >
                {chunks}
              </Link>
            ),
            hosts: (chunks) => (
              <Link
                href="/checks/category/host-validation"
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

        <SeoFaq items={faq} heading={t("link.faqHeading")} />
      </div>

      <ScanCta
        heading={t("link.ctaHeading")}
        body={t("link.ctaBody", { app: APP_NAME })}
      />
    </SeoPageShell>
  );
}
