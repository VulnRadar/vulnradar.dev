import React from "react";
import type { Metadata, Viewport } from "next";
import { cookies, headers } from "next/headers";
import { NextIntlClientProvider } from "next-intl";
import { sharedMessages } from "@/lib/i18n/client-messages";
import { getLocale, getMessages, getTranslations } from "next-intl/server";
import { ThemeProvider } from "@/components/providers/theme-provider";
import { TosGate } from "@/components/auth/tos-gate";
import { BackupCodesMount } from "@/components/shared/backup-codes-mount";
import { DiscordProfileModalWrapper } from "@/components/modals/discord-profile-modal-wrapper";
import { GithubProfileModalWrapper } from "@/components/modals/github-profile-modal-wrapper";
import { AuthProvider } from "@/components/providers/auth-provider";
import { Toaster } from "@/components/ui/toaster";
import { StaffHeartbeat } from "@/components/admin/staff-heartbeat";
import { ImpersonationBanner } from "@/components/admin/impersonation-banner";
import { SiteNotificationsWrapper } from "@/components/shared/site-notifications";
import { CookieNotice } from "@/components/shared/cookie-notice";
import {
  COOKIE_NOTICE_DISMISSED_ATTR,
  COOKIE_NOTICE_STORAGE_KEY,
} from "@/components/shared/cookie-notice-storage";
import { Ipv4Capture } from "@/components/shared/ipv4-capture";
import { OfflineBanner } from "@/components/shared/offline-banner";
import { LeavingNoticeMount } from "@/components/shared/leaving-notice-mount";
import { CommandPaletteMount } from "@/components/shared/command-palette-mount";
import { MaintenanceScreen } from "@/components/shared/maintenance-screen";
import { maintenanceGate } from "@/lib/admin/service-state";
import { supportEmail } from "@/lib/config/support-email";
import { loadFirstPaintBanners } from "@/lib/notifications/active-notifications";
import {
  APP_NAME,
  APP_DESCRIPTION,
  APP_URL,
  STAFF_ROLES,
  SEO_TAGLINE,
  SEO_KEYWORDS,
  SEO_OG_IMAGE,
  SEO_OG_IMAGE_WIDTH,
  SEO_OG_IMAGE_HEIGHT,
  SEO_OG_IMAGE_ALT,
  SEO_TWITTER_HANDLE,
  SEO_LOCALE,
  getSiteVerification,
  BRANDING_PRIMARY_COLOR,
  OPERATOR_PAGE_DATA,
} from "@/lib/config/constants";
import { OrganizationStructuredData } from "@/components/seo/structured-data";
import { ChatWidgetMount } from "@/components/shared/chat-widget-mount";
import { TourMount } from "@/components/shared/tour/tour-mount";

import "./globals.css";

// next/font used to load Inter and JetBrains Mono here into `--font-inter`
// and `--font-jetbrains-mono`, and nothing ever consumed either variable:
// <body> is `font-sans` and tailwind.config.mjs has no fontFamily extension,
// so every surface in this app has always rendered in Tailwind's default
// ui-sans-serif / ui-monospace system stack. The half-wired loaders still
// made the build emit 13 woff2 files, a 4 KB stylesheet with 15 @font-face
// rules linked from every page, and preload Link headers for two of the
// woff2s, all for glyphs no element asked for. Removed rather than wired up,
// because wiring them up would restyle every page in the product, which is a
// design decision and not a cleanup.

const SITE_TITLE = `${APP_NAME} - ${SEO_TAGLINE}`;

// A function, not a constant, so the verification tokens are read from the
// running container's environment on each render instead of from whatever the
// build saw. See getSiteVerification().
export function generateMetadata(): Metadata {
  const { google, bing } = getSiteVerification();
  return {
    title: {
      default: SITE_TITLE,
      template: `%s | ${APP_NAME}`,
    },
    description: APP_DESCRIPTION,
    applicationName: APP_NAME,
    keywords: [...SEO_KEYWORDS],
    authors: [{ name: APP_NAME, url: APP_URL }],
    creator: APP_NAME,
    publisher: APP_NAME,
    // No site-wide canonical. Every public page names its own through
    // pageMetadata(), and the only pages that inherited this one were the 404
    // and error pages, which told Google a missing URL was a copy of the home
    // page.
    // The rasters are drawn from public/favicon.svg by
    // scripts/assets/build-brand-kit.mjs, and every one of them is the round
    // mark on a transparent square, exactly as the SVG draws it. No tile behind
    // the disc, on purpose: iOS paints a home-screen icon's transparent corners
    // black and Android sets an icon on a plate of its own, and that frame is
    // the platform's, not part of the logo. The ICO declares 32x32 rather than
    // "any" because Chrome picks an icon marked "any" over the SVG; it holds
    // 16, 32 and 48. Google Search reads the ICO or the PNG (it does not use an
    // SVG favicon) and wants one at least 48px.
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "32x32" },
        { url: "/favicon.svg", type: "image/svg+xml" },
        { url: "/icon-192.png", type: "image/png", sizes: "192x192" },
      ],
      apple: [{ url: "/apple-touch-icon.png", sizes: "180x180" }],
    },
    manifest: "/manifest.webmanifest",
    openGraph: {
      title: SITE_TITLE,
      description: APP_DESCRIPTION,
      siteName: APP_NAME,
      type: "website",
      url: APP_URL,
      locale: SEO_LOCALE,
      images: [
        {
          url: SEO_OG_IMAGE,
          width: SEO_OG_IMAGE_WIDTH,
          height: SEO_OG_IMAGE_HEIGHT,
          alt: SEO_OG_IMAGE_ALT,
        },
      ],
    },
    twitter: {
      card: "summary_large_image",
      title: SITE_TITLE,
      description: APP_DESCRIPTION,
      // Previously `"@" + APP_NAME`, which published a handle that does not
      // necessarily exist. Omitted unless one is configured.
      ...(SEO_TWITTER_HANDLE ? { site: SEO_TWITTER_HANDLE } : {}),
      images: [{ url: SEO_OG_IMAGE, alt: SEO_OG_IMAGE_ALT }],
    },
    robots: {
      index: true,
      follow: true,
      googleBot: {
        index: true,
        follow: true,
        "max-image-preview": "large",
        "max-snippet": -1,
        "max-video-preview": -1,
      },
    },
    // Ownership tokens. Omitted entirely when unset, since an empty verification
    // tag reads as a failed check.
    ...(google || bing
      ? {
          verification: {
            ...(google ? { google } : {}),
            ...(bing ? { other: { "msvalidate.01": bing } } : {}),
          },
        }
      : {}),
    other: {
      "security-contact": `${APP_URL}/.well-known/security.txt`,
    },
    metadataBase: new URL(APP_URL),
  };
}

export const viewport: Viewport = {
  // The brand blue, matching the same config value app/manifest.ts uses for
  // the PWA's theme_color. (It said "brand cyan" for a long time. The brand
  // has been blue throughout; STYLE.md names that exact wording as how stale
  // cyan kept getting reintroduced, so it is worth not writing it down.)
  // This is also what social embeds (Discord, etc.) read
  // for the link-preview accent bar, so it should be the brand color, not a
  // light/dark background shade.
  themeColor: BRANDING_PRIMARY_COLOR,
  colorScheme: "dark light",
};

/**
 * Everything inside this provider can translate, server components and client
 * components alike. The messages are the reader's language with English
 * behind it (lib/i18n/messages.ts), so a string that has not been translated
 * yet still reads as English rather than as a dotted key.
 */
export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Reading headers() here forces this layout (and everything under it) into
  // per-request dynamic rendering. That is required, not incidental: the
  // nonce below must match the CSP header middleware.ts generates fresh on
  // every single request, and a statically-prerendered page would otherwise
  // bake in a nonce from whenever it was first rendered/cached, which then
  // mismatches nearly every subsequent request's CSP header and gets every
  // script on the page blocked -- inline scripts and Next's own chunks alike.
  const requestHeaders = await headers();
  const nonce = requestHeaders.get("x-nonce") ?? undefined;

  // The language this reader gets, decided in lib/i18n/config.ts. <html lang>
  // has to say it: it is what a screen reader picks a voice from and what a
  // browser offers to translate against.
  const locale = await getLocale();
  const messages = sharedMessages(await getMessages());
  const t = await getTranslations("common");

  // MAINTENANCE_MODE. Enforced here rather than in middleware.ts because the
  // switch is a database-backed registry setting and middleware compiles to
  // the Edge bundle, which cannot import node-postgres. This layout wraps
  // every page in the app, so one check here covers the whole UI surface;
  // middleware.ts keeps the environment-variable break-glass, which is the
  // form that still works when the database is the thing that is down.
  //
  // x-pathname is set by middleware.ts. maintenanceGate() lets /login through
  // for everyone and every path through for staff, so turning this on cannot
  // lock out the person who has to turn it off.
  const maintenance = await maintenanceGate(requestHeaders.get("x-pathname"));
  if (maintenance.active) {
    return (
      <html
        lang={locale}
        className="dark"
        suppressHydrationWarning
        data-scroll-behavior="smooth"
        data-app-url={APP_URL}
        data-operator={OPERATOR_PAGE_DATA}
        data-support-email={supportEmail()}
      >
        <body className="font-sans antialiased" suppressHydrationWarning>
          {/* No AuthProvider, no TosGate, no widgets: every one of those
              fetches on mount, and this page has to render on a deployment
              whose database is unreachable. ThemeProvider is kept so the
              screen is not a flash of the wrong palette. */}
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
            nonce={nonce}
          >
            <MaintenanceScreen message={maintenance.message} />
          </ThemeProvider>
        </body>
      </html>
    );
  }

  // This visitor's site banners, in the first HTML. Left to the client's
  // fetch, a banner arrived with the API answer and pushed the header and
  // every page below it down by its own height. Modals and toasts float, so
  // they still come with the fetch. A banner dismissed by its cookie is left
  // out here, as the client leaves it out.
  const cookieStore = await cookies();
  const siteBanners = (await loadFirstPaintBanners()).filter(
    (n) => cookieStore.get(`dismissed_${n.cookie_id}`)?.value !== "1",
  );

  return (
    <html
      lang={locale}
      className="dark"
      suppressHydrationWarning
      data-scroll-behavior="smooth"
      // Where the browser's own APP_URL comes from (lib/config/app-url.ts):
      // this server's value, so what a client component prints matches the
      // HTML it hydrates, whatever the image was built with.
      data-app-url={APP_URL}
      // The same for the operator's name (lib/config/operator-env.ts). Not the
      // address or the DMCA agent, which this would print on every page.
      data-operator={OPERATOR_PAGE_DATA}
      // And for the support address an admin saved (lib/config/support-email.ts).
      data-support-email={supportEmail()}
    >
      <head>
        <script
          nonce={nonce}
          dangerouslySetInnerHTML={{
            // Stamps two data attributes on <html> from the cached session so
            // the signed-in chrome is correct on the first paint instead of
            // flashing in after /auth/me resolves. The matching rules are in
            // app/globals.css. The public nav (components/landing/landing-nav.tsx)
            // renders both its signed-in and its signed-out buttons and lets
            // data-vr-auth hide the wrong pair (.vr-anon-only, .vr-auth-cta),
            // so it never has to wait for auth state to pick one.
            //
            // It sets attributes and nothing else. The previous version built
            // a <style> element and appended it to document.head, which runs
            // before React hydrates: React then found a node in <head> that
            // its tree did not contain, reported the markup as mismatched and
            // regenerated the whole tree on the client. That regeneration
            // re-entered every route's Suspense boundary, which is why every
            // page rendered its loading.tsx skeleton a second time on top of
            // its own. <html> already carries suppressHydrationWarning, which
            // is exactly what makes an attribute safe to set here.
            //
            // The same trick for the cookie notice (components/shared/
            // cookie-notice.tsx). The notice is in the server HTML so it can
            // paint with the page; a visitor who already dismissed it gets the
            // attribute here, before first paint, and globals.css hides it.
            // data-vr-js is stamped first, outside any try: without JavaScript
            // the notice could never be dismissed, so it stays hidden there.
            //
            // The staff-role list must match isStaffRole()
            // (lib/auth/permissions-client.ts), which auth-provider.tsx uses
            // post-hydration for the same .vr-staff-only class. Derived from
            // STAFF_ROLES itself (every role except USER) so a role added
            // there does not also need remembering here, the way the SSR
            // fast-path drifted before (a 3-role hardcoded list, missing 5 of
            // the then-current 8 staff roles).
            __html: `document.documentElement.setAttribute("data-vr-js","1");try{var d=localStorage.getItem("vr_auth_cache");if(d&&d.length>2){var p=JSON.parse(d),e=document.documentElement;if(p&&p.userId){e.setAttribute("data-vr-auth","1");if(p.role&&${JSON.stringify(Object.values(STAFF_ROLES).filter((r) => r !== STAFF_ROLES.USER))}.includes(p.role)){e.setAttribute("data-vr-staff","1")}}}}catch(e){}try{if(localStorage.getItem(${JSON.stringify(COOKIE_NOTICE_STORAGE_KEY)})==="1")document.documentElement.setAttribute(${JSON.stringify(COOKIE_NOTICE_DISMISSED_ATTR)},"1")}catch(e){}`,
          }}
        />
      </head>
      <body className="font-sans antialiased" suppressHydrationWarning>
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-[100] focus:rounded-md focus:bg-background focus:px-4 focus:py-2 focus:text-foreground focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring"
        >
          {t("skipToContent")}
        </a>
        <OrganizationStructuredData />
        {/* Follow the OS, and fall back to dark when the OS cannot be read.
            `enableSystem` alone did not do this: it only made "system" an
            available choice, while `defaultTheme="dark"` meant a first-time
            visitor whose machine is set to light still got a dark app.

            The fallback is the `class="dark"` on <html> above, not a stored
            preference. Writing "dark" into localStorage here would look like
            the same thing and is the trap: an explicit stored theme outranks
            the system one in next-themes, so it would pin that visitor to dark
            permanently and the app would stop following the OS for them, which
            is the opposite of what this is for. Leaving the SSR class to stand
            covers every case where the system genuinely cannot be read - no
            JS, a blocked or failed script, matchMedia missing - because
            nothing then runs to replace it. */}
        <NextIntlClientProvider locale={locale} messages={messages}>
          {/* The nonce lets next-themes' inline script past the CSP. Without
              it the script was blocked on every page, so the SSR "dark" class
              stood until hydration and a light-theme visitor saw a dark
              first paint. */}
          <ThemeProvider
            attribute="class"
            defaultTheme="system"
            enableSystem
            disableTransitionOnChange
            nonce={nonce}
          >
            <AuthProvider>
              <StaffHeartbeat />
              <Ipv4Capture />
              <ImpersonationBanner />
              <SiteNotificationsWrapper initial={siteBanners} />
              {/* The fixed header sits below the banners by --vr-banner-h,
                  which site-notifications.tsx measures once it has hydrated.
                  Measured here as well, straight after the banners' HTML, so
                  the header is in its place on the first paint rather than
                  moving down to it. */}
              {siteBanners.length > 0 && (
                <script
                  nonce={nonce}
                  dangerouslySetInnerHTML={{
                    __html: `var b=document.querySelector("[data-vr-banner-stack]");if(b)document.documentElement.style.setProperty("--vr-banner-h",b.getBoundingClientRect().height+"px")`,
                  }}
                />
              )}
              <TosGate>{children}</TosGate>
              {/* App-wide, not per page: the product tour walks the reader from
                the scanner through History, Compare, Profile and Teams, and a
                mount inside any one of those would unmount and restart it at
                every crossing. TourMount keeps the tour's own code off the
                ~790 public routes that will never run it. */}
              <TourMount />
              {/* These four are in every route's entry chunk, so each is a
                small gate that imports the real surface only when it has
                something to show: backup codes for an account that needs
                rotating, the OAuth prompts for the redirect that carries
                their parameters, the palette on the first Cmd/Ctrl+K. The
                terms modal is gated the same way inside TosGate. */}
              <BackupCodesMount />
              <DiscordProfileModalWrapper />
              <GithubProfileModalWrapper />
              <ChatWidgetMount />
              <CookieNotice />
              <OfflineBanner />
              <LeavingNoticeMount />
              <CommandPaletteMount />
              <Toaster />
            </AuthProvider>
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
