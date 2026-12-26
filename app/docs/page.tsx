import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { Button } from "@/components/ui/button";
import {
  APP_NAME,
  APP_REPO,
  APP_URL,
  APP_VERSION,
  ENGINE_VERSION,
  TOTAL_CHECKS_LABEL,
  API_CURRENT_VERSION,
  ROUTES,
  RELEASES_URL,
} from "@/lib/config/constants";
import { EXACT_CHECK_CATEGORY_COUNT } from "@/lib/config/check-stats.generated";
import nav from "@/lib/i18n/messages/en/nav.json";
import { DocsBody } from "@/components/docs/docs-body";
import { DOCS_PAGES, DOCS_SHARED_PAGES } from "@/components/docs/docs-nav";
import { DocsHero } from "@/components/docs/docs-hero";
import { DocsPublicByDefault } from "@/components/docs/docs-public-by-default";
import { DocsSearchButton } from "@/components/docs/docs-search";
import { WebPageStructuredData } from "@/components/seo/structured-data";
import { DOCS_HOME_DESCRIPTION, DOCS_HOME_TITLE } from "./docs-home-meta";

// The docs home is a router, not a page to read: it sends each reader down one
// of three paths and keeps the reference shelf in reach. It lists no page
// that is not in the registry, and it takes every page name from there, so a
// rename in components/docs/docs-nav.ts shows up here without a second edit.
// Glosses are the only copy typed in this file.

const eyebrow =
  "font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-primary";
// The padding is on the link and the negative margin keeps the row as tall as
// it was, so the target is 24px or more without moving anything (CLAUDE.md,
// "Target size").
const rowLink =
  "-my-1.5 block rounded-sm py-1.5 text-sm font-medium text-foreground hover:text-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";
const inlineLink =
  "rounded-sm text-[hsl(var(--primary-text))] underline decoration-primary/40 underline-offset-2 hover:decoration-primary focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

function labelOf(href: string): string {
  const page = DOCS_PAGES.find((entry) => entry.href === href);
  if (!page) throw new Error(`${href} is not in the docs registry`);
  return page.label;
}

function PathLink({ href }: { href: string }) {
  return (
    <Link href={href} className={rowLink}>
      {labelOf(href)}
    </Link>
  );
}

/** "scheduled scans, alerts, teams": a sentence of links with their own words. */
function LinkList({ links }: { links: { href: string; text: string }[] }) {
  return links.map((link, i) => (
    <span key={link.href}>
      <Link href={link.href} className={inlineLink}>
        {link.text}
      </Link>
      {i < links.length - 1 ? ", " : "."}
    </span>
  ));
}

const USE_PATH: { href: string; gloss: string }[] = [
  {
    href: "/docs/quickstart",
    gloss: "Paste a URL. No account, about a minute.",
  },
  {
    href: "/docs/results",
    gloss: "Severity, verdict, danger score, grade.",
  },
  { href: "/docs/scanning", gloss: "Crawl, bulk, signed-in, ports." },
  {
    href: "/docs/triage",
    gloss: "Open to fixed, false positives.",
  },
];

const USE_ALSO = [
  { href: "/docs/scheduled-scans", text: "scheduled scans" },
  { href: "/docs/alerts", text: "alerts" },
  { href: "/docs/teams", text: "teams" },
  { href: "/docs/sharing", text: "sharing" },
  { href: "/docs/reports", text: "reports" },
  { href: "/docs/github", text: "GitHub repos" },
  { href: "/docs/ai", text: "AI" },
  { href: "/docs/extension", text: "the browser extension" },
];

const BUILD_PATH = ["/docs/api/quickstart", "/docs/ci", "/docs/webhooks"];
const BUILD_THEN = [
  { href: "/docs/api", text: "API reference" },
  { href: "/docs/cli", text: "CLI" },
  { href: "/docs/api/playground", text: "playground" },
  { href: "/docs/api/migrate-v4", text: "moving from API v3" },
];

const RUN_PATH = [
  "/docs/self-hosting",
  "/docs/self-hosting/production",
  "/docs/self-hosting/upgrades",
];
const RUN_THEN = [
  { href: "/docs/config", text: "configuration" },
  { href: "/docs/administration", text: "administration" },
  { href: "/docs/contributing", text: "contributing" },
];

/**
 * The header's own words for each place in the app, with the page that
 * explains it. The keys are the ones components/scanner/header.tsx reads from
 * the "nav" messages, and a test holds the two lists together.
 */
const WHERE_IN_APP: { key: keyof typeof nav; href: string }[] = [
  { key: "scanner", href: "/docs/scanning" },
  { key: "history", href: "/docs/triage" },
  { key: "repos", href: "/docs/github" },
  { key: "compare", href: "/docs/triage#compare" },
  { key: "shared", href: "/docs/sharing" },
  { key: "teams", href: "/docs/teams" },
  { key: "badge", href: "/docs/sharing#badges" },
  { key: "profile", href: "/docs/account-security" },
];

// The shelf is the registry's "Reference for everyone" section, so it cannot
// drift from the sidebar heading it shares. A page with no gloss here falls
// back to its registry summary.
const SHELF_GLOSS: Record<string, string> = {
  "/docs/checks": `${TOTAL_CHECKS_LABEL} checks in ${EXACT_CHECK_CATEGORY_COUNT} categories`,
  "/docs/rate-limits": "Daily quotas, resets at 00:00 UTC, the 429",
  "/docs/billing": "Limits, credits, cancelling",
  "/docs/troubleshooting": "Every failure message and what to do",
  "/docs/glossary": "Every term the product uses, one line each",
};
const SHELF = DOCS_SHARED_PAGES.map(({ href, summary }) => ({
  href,
  gloss: SHELF_GLOSS[href] ?? summary,
}));

const REPORT_URL = `https://github.com/${APP_REPO}/issues/new?${new URLSearchParams(
  {
    title: "Docs: problem on /docs",
    body: `Page: ${APP_URL}/docs\n\nWhat is wrong:\n`,
  },
).toString()}`;

export default function DocsPage() {
  return (
    <>
      {/* Outside the spaced wrapper: its space-y would push the hero down. No
          nonce: this page stays a plain synchronous render, and a JSON data
          block does not execute, so the CSP does not govern it. */}
      <WebPageStructuredData
        type="CollectionPage"
        path="/docs"
        name={DOCS_HOME_TITLE}
        description={DOCS_HOME_DESCRIPTION}
      />
      <DocsBody page="home" className="max-w-5xl space-y-12 sm:space-y-14">
        <div>
          {/* The kicker is "Documentation": the home's section in the registry. */}
          <DocsHero
            title={`${APP_NAME} documentation`}
            description="Three ways in. Pick the one that sounds like you: each is three or four pages read in order, and all three lean on the same reference shelf."
          />
          <DocsSearchButton className="mt-6 sm:max-w-lg" />
        </div>

        <div>
          <h2 className="sr-only">Choose a path</h2>
          <div className="grid gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] lg:gap-10">
            <div className="min-w-0 space-y-6">
              <section
                aria-labelledby="use-heading"
                className="rounded-xl border border-border bg-card p-5 sm:p-6"
              >
                <p id="use-heading" className={cn(eyebrow, "mb-2")}>
                  Use {APP_NAME}
                </p>
                <p className="mb-5 max-w-[50ch] text-[15px] leading-relaxed text-foreground/85">
                  Scan your own sites, read what comes back, fix what matters.
                </p>
                <ol className="list-decimal space-y-3 pl-5 marker:tabular-nums marker:text-muted-foreground">
                  {USE_PATH.map((step, i) => (
                    <li key={step.href}>
                      <PathLink href={step.href} />
                      <span
                        className={cn(
                          "block text-[13px] leading-relaxed text-muted-foreground",
                          i > 0 && "hidden sm:block",
                        )}
                      >
                        {step.gloss}
                      </span>
                    </li>
                  ))}
                </ol>
                <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-5">
                  <Button
                    asChild
                    size="lg"
                    shape="pill"
                    className="h-11 px-6 gap-2"
                  >
                    <Link href="/docs/quickstart">
                      {labelOf("/docs/quickstart")}
                    </Link>
                  </Button>
                  <span className="text-[13px] text-muted-foreground">
                    or skip the reading:{" "}
                    <Link href={ROUTES.DEMO} className={inlineLink}>
                      scan now
                    </Link>
                  </span>
                </div>
                <p className="mt-6 max-w-[60ch] border-t border-border/50 pt-4 text-[13px] leading-relaxed text-muted-foreground">
                  Also for you: <LinkList links={USE_ALSO} />
                </p>
              </section>

              <DocsPublicByDefault />
            </div>

            <div className="min-w-0 space-y-6">
              <section aria-labelledby="build-heading">
                <p id="build-heading" className={cn(eyebrow, "mb-2")}>
                  Build on it
                </p>
                <p className="mb-4 max-w-[44ch] text-[15px] leading-relaxed text-foreground/85">
                  Call the API, fail a build, receive webhooks.
                </p>
                <ol className="list-decimal space-y-2 pl-5 marker:tabular-nums marker:text-muted-foreground">
                  {BUILD_PATH.map((href) => (
                    <li key={href}>
                      <PathLink href={href} />
                    </li>
                  ))}
                </ol>
                <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
                  Then: <LinkList links={BUILD_THEN} />
                </p>
              </section>

              <section
                aria-labelledby="run-heading"
                className="border-t border-border/50 pt-6"
              >
                <p id="run-heading" className={cn(eyebrow, "mb-2")}>
                  Run your own
                </p>
                <p className="mb-4 max-w-[44ch] text-[15px] leading-relaxed text-foreground/85">
                  GPL-3.0, the same code that runs vulnradar.dev, on your
                  server.
                </p>
                <ol className="list-decimal space-y-2 pl-5 marker:tabular-nums marker:text-muted-foreground">
                  {RUN_PATH.map((href) => (
                    <li key={href}>
                      <PathLink href={href} />
                    </li>
                  ))}
                </ol>
                <p className="mt-4 text-[13px] leading-relaxed text-muted-foreground">
                  Then: <LinkList links={RUN_THEN} />
                </p>
              </section>
            </div>
          </div>
        </div>

        <section aria-labelledby="where-heading">
          <h2
            id="where-heading"
            className="mb-4 text-base font-semibold tracking-tight text-foreground"
          >
            Find a page by where you are in the app
          </h2>
          <dl className="grid gap-x-10 border-t border-border/50 sm:grid-cols-2">
            {WHERE_IN_APP.map(({ key, href }) => (
              <div
                key={key}
                className="grid grid-cols-[6rem_minmax(0,1fr)] items-baseline gap-3 border-b border-border/50 py-3"
              >
                <dt className="text-sm text-muted-foreground">{nav[key]}</dt>
                <dd>
                  <Link href={href} className={rowLink}>
                    {labelOf(href.split("#")[0])}
                  </Link>
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <section aria-labelledby="shelf-heading">
          <h2
            id="shelf-heading"
            className="mb-4 text-base font-semibold tracking-tight text-foreground"
          >
            Reference for everyone
          </h2>
          <dl className="divide-y divide-border/50 border-y border-border/50">
            {SHELF.map(({ href, gloss }) => (
              <div
                key={href}
                className="grid gap-1 py-3 sm:grid-cols-[minmax(0,15rem)_minmax(0,1fr)] sm:gap-4"
              >
                <dt>
                  <PathLink href={href} />
                </dt>
                <dd className="text-sm leading-relaxed text-muted-foreground">
                  {gloss}
                </dd>
              </div>
            ))}
          </dl>
        </section>

        <footer className="space-y-3 border-t border-border/50 pt-6 text-[13px] text-muted-foreground">
          <p>
            Stuck?{" "}
            <Link href="/docs/support" className={inlineLink}>
              {labelOf("/docs/support")}
            </Link>
            . Wrong page?{" "}
            <a
              href={REPORT_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={inlineLink}
            >
              Report it on GitHub
            </a>
            . These docs are in English only.
          </p>
          <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2 font-mono text-xs">
            <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
              <div className="flex items-baseline gap-1.5">
                <dt>app</dt>
                <dd className="text-foreground">{APP_VERSION}</dd>
              </div>
              <div className="flex items-baseline gap-1.5">
                <dt>engine</dt>
                <dd className="text-foreground">{ENGINE_VERSION}</dd>
              </div>
              <div className="flex items-baseline gap-1.5">
                <dt>API</dt>
                <dd className="text-foreground">{API_CURRENT_VERSION}</dd>
              </div>
            </dl>
            <a
              href={RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(inlineLink, "-my-1.5 py-1.5 font-sans")}
            >
              Check for a newer release
            </a>
          </div>
        </footer>
      </DocsBody>
    </>
  );
}
