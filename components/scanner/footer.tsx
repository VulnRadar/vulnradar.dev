// Server component. It was marked "use client" and uses no state, no
// effects, no handlers and no browser API - and it is rendered directly by
// server components on ~45 pages (both page shells and the landing page),
// so the directive pulled the footer and its whole import graph into the
// client bundle and the hydration pass of nearly every route in the
// product. ThemedLogo and SocialLinks are server components too, so
// nothing below this needs a client boundary either.

import Link from "next/link";
import { Heart, Mail } from "lucide-react";
import { FaGithub } from "react-icons/fa";
import {
  APP_VERSION,
  APP_NAME,
  APP_REPO,
  APP_URL,
  ROUTES,
  BILLING_ENABLED,
  HOSTING_PROVIDER,
  OPERATOR_MESSAGE_VALUES,
} from "@/lib/config/client-constants";
import { Button } from "@/components/ui/button";
import { ThemedLogo } from "@/components/shared/themed-logo";
import { SocialLinks } from "@/components/shared/social-links";
import { focus } from "@/lib/ui/animations";
import { useTranslations } from "next-intl";

// One shape for every icon link in the bottom bar, the pre-existing repo and
// email marks included, so the row stays uniform however many social accounts
// are configured. 44px below sm is the project's touch minimum; the mark
// itself stays h-4, so nothing about the row's visual weight changes. Pill
// radius per the radius ladder: this is an icon button.
const iconLinkClass = `inline-flex h-11 w-11 sm:h-9 sm:w-9 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground ${focus.ring}`;

// Column links are standalone, so each one carries its own 32px box (WCAG 2.5.8
// wants 24). The padding is on the link, not a space-y gap between the items,
// and no negative margin: an <li> is a plain block, so the margins would
// collapse out of it and put the old gap back.
const listLinkClass = `block rounded-sm py-1.5 transition-colors hover:text-foreground ${focus.ring}`;

// Read once when the module loads (a server start or a page load), not during
// render: a render is meant to be a pure function of its inputs.
const COPYRIGHT_YEAR = new Date().getFullYear();

export function Footer() {
  // useTranslations, not the async getTranslations: this file renders inside
  // server trees (the page shells) AND inside client ones (the docs, legal and
  // demo shells, the attack-surface page), and an async server component
  // cannot be rendered by a client component. next-intl's hook reads the
  // request config on the server and the provider in the browser, so one call
  // works in both.
  const t = useTranslations("footer");
  const host = HOSTING_PROVIDER;
  return (
    <footer
      data-page-footer
      className="border-t border-border bg-background mt-auto"
    >
      {/* max-w-6xl and a flat px-6, the measure the nav and every public page
          above it use. This was max-w-7xl with a lg:px-8, so on a wide screen
          the footer's wordmark started about 56px to the left of the nav's. */}
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-16 max-sm:pb-20">
        {/* Two columns below md. One column stacked the brand block and 22 links
            into a screen and a half on a phone. The brand block spans both. */}
        <nav
          aria-label={t("navLabel")}
          className="grid grid-cols-2 md:grid-cols-5 gap-x-6 gap-y-10 md:gap-10 mb-12"
        >
          {/* Brand */}
          <div className="col-span-2">
            <div className="flex items-center gap-2.5 mb-4">
              <ThemedLogo
                width={24}
                height={24}
                className="h-6 w-6"
                alt={t("logoAlt", { app: APP_NAME })}
              />
              <span className="text-base font-mono font-semibold text-foreground">
                {APP_NAME}
              </span>
              <span
                className="inline-flex items-center rounded-full bg-primary/10 border border-primary/30 px-2 py-0.5 text-[10px] font-medium font-mono text-primary"
                suppressHydrationWarning
              >
                v{APP_VERSION}
              </span>
            </div>
            <p className="text-sm text-muted-foreground leading-relaxed mb-5 max-w-xs">
              {t("tagline")}
            </p>
            <Button
              asChild
              variant="outline"
              size="sm"
              className="gap-2 h-9 border-primary/20 bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary hover:border-primary/30"
            >
              <Link href={ROUTES.DONATE}>
                <Heart className="h-3.5 w-3.5 fill-current" />
                {t("support", { app: APP_NAME })}
              </Link>
            </Button>
          </div>

          {/* Product */}
          <div>
            <h3 className="font-semibold text-sm mb-4 text-foreground">
              {t("product")}
            </h3>
            <ul className="text-sm text-muted-foreground">
              {/* Scanner, History, Compare and Badges all need a session, so
                  this public footer links none of them: for a signed-out
                  visitor, and for a crawler, each was a redirect to /login. */}
              <li>
                <Link href="/tools" className={listLinkClass}>
                  {t("freeTools")}
                </Link>
              </li>
              <li>
                <Link href="/checks" className={listLinkClass}>
                  {t("checkReference")}
                </Link>
              </li>
              {BILLING_ENABLED && (
                <li>
                  <Link href={ROUTES.PRICING} className={listLinkClass}>
                    {t("pricing")}
                  </Link>
                </li>
              )}
            </ul>
          </div>

          {/* Resources */}
          <div>
            <h3 className="font-semibold text-sm mb-4 text-foreground">
              {t("resources")}
            </h3>
            <ul className="text-sm text-muted-foreground">
              <li>
                <Link href={ROUTES.ABOUT} className={listLinkClass}>
                  {t("about")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.CONTACT} className={listLinkClass}>
                  {t("contact")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.DOCS} className={listLinkClass}>
                  {t("documentation")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.DOCS_API} className={listLinkClass}>
                  {t("apiReference")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.DOCS_SELF_HOSTING} className={listLinkClass}>
                  {t("setupGuide")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.CHANGELOG} className={listLinkClass}>
                  {t("changelog")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.BASELINE} className={listLinkClass}>
                  {t("baseline")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.ROADMAP} className={listLinkClass}>
                  {t("roadmap")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.PUBLIC_SCANS} className={listLinkClass}>
                  {t("publicScans")}
                </Link>
              </li>
              <li>
                <Link href="/alternatives" className={listLinkClass}>
                  {t("comparedToOthers")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.SECURITY} className={listLinkClass}>
                  {t("security")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.BRAND} className={listLinkClass}>
                  {t("brand")}
                </Link>
              </li>
              {/* The site map written for AI tools, linked from every page so
                  a crawler finds it. A file name, so it isn't translated. */}
              <li>
                <a href="/llms.txt" className={listLinkClass}>
                  llms.txt
                </a>
              </li>
            </ul>
          </div>

          {/* Legal */}
          <div>
            <h3 className="font-semibold text-sm mb-4 text-foreground">
              {t("legal")}
            </h3>
            <ul className="text-sm text-muted-foreground">
              <li>
                <Link href={ROUTES.LEGAL_TERMS} className={listLinkClass}>
                  {t("terms")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.LEGAL_PRIVACY} className={listLinkClass}>
                  {t("privacy")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.LEGAL_ACCEPTABLE_USE}
                  className={listLinkClass}
                >
                  {t("acceptableUse")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.LEGAL_DISCLAIMER} className={listLinkClass}>
                  {t("disclaimer")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.LEGAL_DMCA} className={listLinkClass}>
                  {t("dmca")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.LEGAL_REFUNDS} className={listLinkClass}>
                  {t("refunds")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.LEGAL_SUPPORT} className={listLinkClass}>
                  {t("supportTerms")}
                </Link>
              </li>
              <li>
                <Link href="/legal/accessibility" className={listLinkClass}>
                  {t("accessibility")}
                </Link>
              </li>
              <li>
                <Link href={ROUTES.GDPR_REQUEST} className={listLinkClass}>
                  {t("gdpr")}
                </Link>
              </li>
            </ul>
          </div>
        </nav>

        {/* Bottom bar */}
        <div className="border-t border-border pt-8 flex flex-col sm:flex-row items-center justify-between gap-4">
          <div className="flex flex-col items-center gap-1 text-sm text-muted-foreground sm:items-start">
            <p>
              {t("copyright", {
                year: COPYRIGHT_YEAR,
                ...OPERATOR_MESSAGE_VALUES,
              })}
            </p>
            {/* A plain followed link, not nofollow: crediting the company
                that runs the servers is an editorial statement of fact, and
                it is in the server-rendered HTML of every page that has a
                footer. If hosting is ever given in exchange for this link,
                Google's link policy wants rel="sponsored" on it instead. */}
            {host && (
              <p>
                {t.rich("hostedBy", {
                  provider: host.name,
                  link: (chunks) => (
                    <a
                      href={host.url}
                      className={`rounded-sm py-1.5 underline underline-offset-4 decoration-border transition-colors hover:text-foreground hover:decoration-foreground ${focus.ring}`}
                    >
                      {chunks}
                    </a>
                  ),
                })}
              </p>
            )}
          </div>
          {/* This row was already the footer's icon-link row (the repo mark
              and the support address), so the social accounts join it rather
              than getting a block of their own: same muted h-4 marks, same
              weight, one place to look. The -mx-2.5 cancels the padding the
              targets add so the row still lines up with the columns above.
              Wraps because the registry can hold ten platforms. */}
          <div className="flex flex-wrap items-center justify-center gap-y-1 -mx-2.5 sm:justify-end">
            <a
              // The repository's own URL, not the /github short link the
              // social icons use. Search engines confused this project with
              // another repository named VulnRadar, and a redirect on every
              // page is a weaker statement than a direct link that says which
              // repository this site's source lives in. APP_REPO is config,
              // so a rename is still one edit.
              href={`https://github.com/${APP_REPO}`}
              target="_blank"
              rel="noopener noreferrer"
              className={iconLinkClass}
              aria-label="GitHub"
              title="GitHub"
            >
              <FaGithub className="h-4 w-4" aria-hidden="true" />
            </a>
            <SocialLinks className={iconLinkClass} iconClassName="h-4 w-4" />
            {/* The contact page, not a mailto.

                Cloudflare's Email Address Obfuscation rewrites any address in
                the HTML into /cdn-cgi/l/email-protection#<hex> and injects
                cloudflare-static/email-decode.min.js to put it back. That
                script arrives with no nonce, and this app's CSP uses
                'strict-dynamic', under which 'self' and every host source are
                ignored and only nonced scripts run. So the decoder was blocked
                on every page and this icon led to a Cloudflare error page
                rather than a mail client.

                A path of ours cannot be rewritten, and the form behind it
                records the message instead of depending on mail reaching us.
                The addresses on the legal pages are still real mailtos and
                still need the Cloudflare setting turned off. */}
            <a
              href={ROUTES.CONTACT}
              className={iconLinkClass}
              aria-label={t("contactUs")}
              title={t("contactUs")}
            >
              <Mail className="h-4 w-4" aria-hidden="true" />
            </a>
            <span className="px-2.5 text-xs text-muted-foreground">
              {APP_URL.replace(/^https?:\/\//, "")}
            </span>
          </div>
        </div>
      </div>
    </footer>
  );
}

// Four short links and a credit: the whole job of the signed-in footer. Each
// link carries its own 32px box (py-2 on a 16px line) so the row clears the
// 24px target minimum without a taller bar.
const appLinkClass = `block rounded-sm py-2 transition-colors hover:text-foreground ${focus.ring}`;

/**
 * The one-line footer for signed-in app pages (AppPageShell); public pages keep
 * the full Footer above. The app is a tool, and a marketing footer under every
 * table was most of what a short page showed.
 *
 * Legal, contact, the version (a link to what changed in it) and the credit
 * line. data-page-footer is what the floating assistant launcher reads to stop
 * at this footer's top edge instead of covering it. On a phone it stays in its
 * corner, so both footers end with room for it (max-sm:pb-20).
 *
 * A server component for the same reason Footer is: no state, no handlers.
 */
export function AppFooter() {
  const t = useTranslations("footer");
  const host = HOSTING_PROVIDER;
  return (
    <footer
      data-page-footer
      className="mt-auto border-t border-border/50 bg-background"
    >
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-5 gap-y-0 px-4 py-2 text-xs text-muted-foreground max-sm:pb-20 sm:px-6">
        <nav
          aria-label={t("appNavLabel")}
          className="flex flex-wrap items-center gap-x-5"
        >
          <Link href={ROUTES.LEGAL_TERMS} className={appLinkClass}>
            {t("terms")}
          </Link>
          <Link href={ROUTES.LEGAL_PRIVACY} className={appLinkClass}>
            {t("privacy")}
          </Link>
          <Link href={ROUTES.LEGAL_DMCA} className={appLinkClass}>
            {t("dmca")}
          </Link>
          <Link href={ROUTES.CONTACT} className={appLinkClass}>
            {t("contact")}
          </Link>
          <Link
            href={ROUTES.CHANGELOG}
            className={`block rounded-sm py-2 font-mono transition-colors hover:text-foreground ${focus.ring}`}
            suppressHydrationWarning
          >
            v{APP_VERSION}
          </Link>
        </nav>
        <p className="py-2 sm:ml-auto">
          {t("copyright", {
            year: COPYRIGHT_YEAR,
            ...OPERATOR_MESSAGE_VALUES,
          })}{" "}
          {host
            ? t.rich("madeBy", {
                provider: host.name,
                link: (chunks) => (
                  <a
                    href={host.url}
                    className={`rounded-sm py-1.5 underline underline-offset-4 decoration-border transition-colors hover:text-foreground hover:decoration-foreground ${focus.ring}`}
                  >
                    {chunks}
                  </a>
                ),
              })
            : t("madeByOnly")}
        </p>
      </div>
    </footer>
  );
}
