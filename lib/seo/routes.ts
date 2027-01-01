// Single source of truth for which routes exist, which ones search engines
// should index, and the date each one last changed.
//
// lib/seo/sitemap-xml.ts (the /sitemap.xml route) and app/robots.ts both read
// from here, so a new public page only has to be added once and cannot end up
// in the sitemap while being disallowed in robots.txt. There is no changefreq
// and no priority: Google ignores both.

import { getAllChecks, SEO_CATEGORIES } from "@/lib/seo/checks-content";
import { getAllAlternatives } from "@/lib/seo/alternatives";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { DOCS_LAST_MODIFIED } from "@/lib/docs/last-modified.generated";
import { pageDate } from "@/lib/seo/page-dates";
import { TERMS_UPDATED_AT } from "@/lib/config/constants";
import { REFERRAL_TERMS_DATE } from "@/lib/referrals/states";
import { CHANGELOG } from "@/lib/changelog/data";
import { releaseIsoDate } from "@/components/changelog/release-meta";
import {
  CHANGELOG_PAGE_COUNT,
  changelogPageHref,
  releaseHref,
} from "@/components/changelog/pagination";

export interface PublicRoute {
  path: string;
  /**
   * `YYYY-MM-DD` of the last real change to what the page renders from data,
   * where one is known. Omitted otherwise, and the sitemap then publishes no
   * lastmod for the route rather than a made-up one. Never a build time.
   */
  lastModified?: string;
}

// The history is paginated newest first, so a new release shifts every page:
// each one changed when the newest release did. Until that release has a real
// date (4.0.0 reads "Unreleased" until the release is cut) the list pages
// publish none, never an older release's date and never the build time.
const CHANGELOG_LIST_DATE = releaseIsoDate(CHANGELOG[0]?.date ?? "");

/**
 * Pages whose content is page code with no data behind it, so a date for them
 * could only be a guess. Google allows a sitemap entry with no lastmod, and a
 * guessed one is worse: it stops trusting the field for the whole site.
 */
export const UNDATED_ROUTES: readonly string[] = [
  "/",
  "/pricing",
  "/demo",
  "/tools",
  "/tools/api-scanner",
  "/tools/link-checker",
  "/contact",
  "/security",
  "/security/hall-of-fame",
  "/about",
  "/brand",
  "/donate",
  "/baseline",
  "/roadmap",
  "/signup",
  "/login",
];

/**
 * Hand-listed pages that should be crawled and indexed. Ordered roughly by
 * how much we want them to rank. The large SEO surfaces (per-check,
 * per-category, per-competitor) are appended below, generated from the same
 * data the pages render so the sitemap can never drift out of sync with them.
 */
export const STATIC_PUBLIC_ROUTES: readonly PublicRoute[] = [
  // The ROOT, not /landing. "/" serves the home page and /landing serves the
  // same page with "/" as its canonical, so "/" is the one URL listed.
  { path: "/" },
  { path: "/pricing" },
  { path: "/demo" },
  { path: "/checks", lastModified: pageDate("/checks") },
  { path: "/alternatives", lastModified: pageDate("/alternatives") },
  { path: "/tools" },
  { path: "/tools/api-scanner" },
  { path: "/tools/link-checker" },
  { path: "/changelog", lastModified: CHANGELOG_LIST_DATE },
  { path: "/contact" },
  { path: "/security" },
  { path: "/security/hall-of-fame" },
  { path: "/about" },
  { path: "/brand" },
  { path: "/donate" },
  { path: "/baseline" },
  { path: "/roadmap" },
  { path: "/signup" },
  { path: "/login" },
  // The "Last updated" date each legal page shows by default.
  ...[
    "/legal",
    "/legal/terms",
    "/legal/privacy",
    "/legal/acceptable-use",
    "/legal/disclaimer",
    "/legal/accessibility",
    "/legal/dmca",
    "/legal/refunds",
    "/legal/support",
  ].map((path) => ({ path, lastModified: TERMS_UPDATED_AT })),
  // Its own date and version: the main Terms date forces re-acceptance.
  { path: "/legal/referral-program", lastModified: REFERRAL_TERMS_DATE },
];

// Generated SEO routes. Built from the exact same loaders the pages use, so
// adding a check JSON entry or a competitor automatically adds its sitemap
// entry with no second edit here.

// The docs set used to be hand-typed here, and it drifted: DOCS_NAV had grown
// to 20 entries while this file still listed 11, so nine indexable docs pages
// had their own metadata and JSON-LD but no sitemap entry. Deriving them from
// the same table that renders the sidebar makes that impossible to repeat.
// docs-nav.ts is a plain data module with no client-only imports. The date is
// the page file's last commit (scripts/docs/last-modified.mjs), cut to the
// day; a page with no entry there has no date.
const DOCS_ROUTES: readonly PublicRoute[] = DOCS_PAGES.map((page) => ({
  path: page.href,
  lastModified: DOCS_LAST_MODIFIED[page.source]?.slice(0, 10),
}));

const CATEGORY_ROUTES: readonly PublicRoute[] = SEO_CATEGORIES.map(
  (category) => ({
    path: `/checks/category/${category}`,
    lastModified: pageDate(`/checks/category/${category}`),
  }),
);

const ALTERNATIVE_ROUTES: readonly PublicRoute[] = getAllAlternatives().map(
  (alt) => ({
    path: `/alternatives/${alt.slug}`,
    lastModified: pageDate(`/alternatives/${alt.slug}`),
  }),
);

// The whole per-check set used to share one build timestamp with everything
// else in the sitemap, which claimed all ~820 URLs changed at the same instant
// on every deploy: Google's documented response to a lastmod that is not
// consistently accurate is to ignore the field for the entire site. A check
// page's date moves only when that check's own rendered fields change.
const CHECK_ROUTES: readonly PublicRoute[] = getAllChecks().map((check) => ({
  path: `/checks/${check.id}`,
  lastModified: pageDate(check.id),
}));

// The history is server-rendered as numbered pages and one page per release,
// so a search for "VulnRadar 3.8.0 release notes" can land on that release.
// Page 1 is the hand-listed /changelog above. A release still marked
// "Unreleased" has no date to report, so it gets no lastmod rather than a
// made-up one.
const CHANGELOG_PAGE_ROUTES: readonly PublicRoute[] = Array.from(
  { length: CHANGELOG_PAGE_COUNT - 1 },
  (_, i) => ({
    path: changelogPageHref(i + 2),
    lastModified: CHANGELOG_LIST_DATE,
  }),
);

const CHANGELOG_RELEASE_ROUTES: readonly PublicRoute[] = CHANGELOG.map(
  (release) => ({
    path: releaseHref(release.version),
    lastModified: releaseIsoDate(release.date),
  }),
);

/**
 * Every crawlable, indexable route: the hand-listed pages plus the generated
 * per-category, per-competitor, and per-check pages.
 */
export const PUBLIC_ROUTES: readonly PublicRoute[] = [
  ...STATIC_PUBLIC_ROUTES,
  ...DOCS_ROUTES,
  ...CATEGORY_ROUTES,
  ...ALTERNATIVE_ROUTES,
  ...CHANGELOG_PAGE_ROUTES,
  ...CHANGELOG_RELEASE_ROUTES,
  ...CHECK_ROUTES,
];

/**
 * Paths crawlers must not FETCH. Short on purpose: Disallow is not how a page
 * is kept out of search (see the note at the bottom of this list), so what is
 * here is only what a crawler must not request at all.
 *
 * /shared/, /host/, /browser/ and /badge used to be listed. All four carry a
 * noindex, and the Disallow stopped Google ever reading it, so a scan report
 * linked from elsewhere could sit in the index as "Indexed, though blocked by
 * robots.txt" (Search Console counted 16 blocked URLs). They are crawlable now
 * and the noindex does the job. That also let link-preview bots back in
 * without a robots.txt group of their own.
 */
export const DISALLOWED_PATHS: readonly string[] = [
  "/api/",
  // Cloudflare's own addresses. It rewrites anything shaped like an email
  // address into a link to one of them, and a crawler that follows it gets 404.
  "/cdn-cgi/",
  // One-time-token pages: a crawler FETCHING one can consume the token and
  // break the user's real click. Not an indexing decision. /forgot-password
  // is not one of them: it is the form that asks for a reset email, holds no
  // token, is linked from /login, and is kept out of search by its noindex.
  "/verify-email",
  "/reset-password",
  "/unsubscribe",
  // Token-gated staff invite acceptance. Public in the middleware sense (the
  // invitee has no account yet, see lib/config/public-paths.ts) but every URL
  // carries a single-use token, so an indexed copy is a dead link at best and
  // a leaked invite at worst.
  "/staff-invite",
  // Development-only workbenches (app/dev/modals). app/dev/modals/page.tsx
  // already calls notFound() in a production build and "/dev" is deliberately
  // absent from PUBLIC_PATHS, so this is the third layer rather than the only
  // one: it keeps the path out of robots.txt and the sitemap even if somebody
  // later adds a /dev page that forgets the gate.
  "/dev",
  // Auth-gated app routes are deliberately NOT listed here.
  //
  // Disallow does not prevent indexing. Google can index a blocked URL from an
  // external link, and, worse, a Disallow stops the crawler from ever fetching
  // the page, which means it never reads the noindex tag that would actually
  // keep it out. Disallow plus noindex is self-defeating: the first blocks the
  // second from being seen. Search Console reported exactly that state for
  // /compare, /dashboard and /profile under "Blocked by robots.txt".
  //
  // Those routes all declare privatePageMetadata, which sets
  // robots: { index: false, follow: false }, and they require a session, so an
  // anonymous crawler that follows one lands on the login page. Letting the
  // crawler fetch them is what makes the noindex effective. The cost is a
  // handful of crawl fetches.
  //
  // It also stops robots.txt publishing the location of the admin panel, which
  // our own scanner reports as a medium finding on other people's sites and
  // was reporting on ours. That is a consequence of the change rather than the
  // reason for it: the indexing argument stands on its own.
  //
  // /api/ stays: it serves no HTML, so there is no tag to carry a noindex and
  // Disallow is the only control available.
] as const;

/**
 * Paths VulnRadar's own scan crawler skips during discovery, published to
 * robots.txt under a `User-agent: VulnRadar` group (app/robots.ts) and honored
 * by lib/scanner/crawl-discovery.ts. These are large SEO surfaces (the ~750
 * per-check "how to fix" guides): real public pages that STAY in the sitemap
 * and fully indexable by search engines via the `*` group, but enumerating all
 * of them fills a multi-page scan with our own marketing pages. This is also
 * the documented pattern for anyone else: a `User-agent: VulnRadar` Disallow
 * group keeps pages out of a VulnRadar scan without hiding them from search.
 */
export const SCANNER_DISALLOWED_PATHS: readonly string[] = ["/checks"] as const;
