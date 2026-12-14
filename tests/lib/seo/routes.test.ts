/**
 * DISALLOWED_PATHS is what app/robots.ts publishes. A page can be noindex in
 * its own metadata and still be invited into robots.txt, which is what
 * happened to /admin (AUDIT-014#seo-15): the meta tag stops the indexing but
 * only after the crawler has already spent the fetch. The opposite mistake is
 * the one this file mostly guards now: a noindex page that robots.txt also
 * blocks, so the noindex is never read.
 */
import { describe, it, expect, vi } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  DISALLOWED_PATHS,
  PUBLIC_ROUTES,
  SCANNER_DISALLOWED_PATHS,
  STATIC_PUBLIC_ROUTES,
  UNDATED_ROUTES,
} from "@/lib/seo/routes";
import { APP_NAME, APP_URL, TERMS_UPDATED_AT } from "@/lib/config/constants";
import { pageDate } from "@/lib/seo/page-dates";
import { REFERRAL_TERMS_DATE } from "@/lib/referrals/states";
import { getAllChecks, SEO_CATEGORIES } from "@/lib/seo/checks-content";
import { getAllAlternatives } from "@/lib/seo/alternatives";
import { DOCS_PAGES } from "@/components/docs/docs-nav";
import { sitemapEntries } from "@/lib/seo/sitemap-xml";
import robots from "@/app/robots";

// The docs map is written by the integrator after a wave lands, so it is empty
// on a branch. Give every page a date here so the rule below covers the docs
// routes too.
vi.mock("@/lib/docs/last-modified.generated", async () => {
  const { DOCS_PAGES: pages } = await import("@/components/docs/docs-nav");
  return {
    DOCS_LAST_MODIFIED: Object.fromEntries(
      pages.map((page) => [page.source, "2026-03-04T10:00:00+02:00"]),
    ),
  };
});

const APP_DIR = join(process.cwd(), "app");

function isDisallowed(path: string): boolean {
  return DISALLOWED_PATHS.some((prefix) => path.startsWith(prefix));
}

/** Every layout.tsx under app/ that calls privatePageMetadata. */
function privateLayoutPaths(): string[] {
  const found: string[] = [];

  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      if (entry.name !== "layout.tsx") continue;
      const source = readFileSync(full, "utf8");
      for (const match of source.matchAll(
        /privatePageMetadata\(\s*(?:"[^"]*"|`[^`]*`)\s*,\s*(?:"([^"]*)"|`([^`]*)`)/g,
      )) {
        const raw = match[1] ?? match[2] ?? "";
        // Template segments like `/host/${hostname}` compare on their static
        // prefix, which is what prefix matching keys on anyway.
        const path = raw.split("${")[0];
        if (path.startsWith("/")) found.push(path);
      }
    }
  }

  walk(APP_DIR);
  return [...new Set(found)];
}

describe("DISALLOWED_PATHS", () => {
  /**
   * The invariant inverted, deliberately.
   *
   * It used to be "every private route is disallowed". That is the wrong tool:
   * Disallow does not prevent indexing (Google can index a blocked URL from an
   * external link) and it stops the crawler fetching the page, so the noindex
   * tag that WOULD keep it out is never read. Disallow plus noindex is
   * self-defeating, and Search Console reported exactly that for /compare,
   * /dashboard and /profile under "Blocked by robots.txt".
   *
   * So the rule now is the opposite: a route that carries noindex must NOT be
   * disallowed, because the crawler has to reach it to see the tag. Anything
   * that cannot carry a tag, /api/ above all, still needs Disallow and is
   * exempt here.
   */
  it("lets the crawler reach every noindex route, so the tag is actually read", () => {
    // Two exemptions, and neither is about indexing.
    //
    // /api/ serves JSON: there is no document to put a meta tag in, so
    // Disallow is the only control that exists.
    //
    // The token pages are the more important one. A crawler that FETCHES a
    // password reset, email verification, unsubscribe or staff invite link can
    // consume the one-time token in it, and the user's real click then fails.
    // Keeping a crawler out of those is not an indexing decision at all, and
    // Disallow is the right tool for it. They are unguessable anyway, so
    // nothing is disclosed by naming the prefix.
    const CANNOT_CARRY_A_TAG = [
      "/api/",
      "/reset-password",
      "/verify-email",
      "/unsubscribe",
      "/staff-invite",
    ];
    // A dynamic layout records its static prefix ("/shared" for
    // /shared/[token]), and "/shared" does not start with a "/shared/" rule,
    // so the check also tries a child path. Without that, this test passed
    // while /shared/, /host/ and /browser/ were noindex AND disallowed.
    const blocked = [
      ...privateLayoutPaths(),
      "/shared",
      "/host",
      "/browser",
      "/badge",
    ].filter(
      (p) =>
        !CANNOT_CARRY_A_TAG.some((prefix) => p.startsWith(prefix)) &&
        (isDisallowed(p) || isDisallowed(`${p}/x`)),
    );
    expect(
      blocked,
      "these declare privatePageMetadata (noindex) and are also disallowed, " +
        "so the crawler can never fetch them to read the noindex",
    ).toEqual([]);
  });

  it("still disallows what cannot carry a noindex tag", () => {
    // /api/ serves JSON, so there is no document to put a meta tag in and
    // Disallow is the only control that applies.
    expect(isDisallowed("/api/")).toBe(true);
  });

  it("publishes the same rules to every crawler group except our own scanner", () => {
    // Googlebot is named in the AI-crawler group, so it reads that group and
    // never the "*" one: every group has to carry the same list.
    const groups = [robots().rules].flat();
    expect(groups.length).toBeGreaterThan(1);
    for (const group of groups) {
      const expected =
        group.userAgent === APP_NAME
          ? [...DISALLOWED_PATHS, ...SCANNER_DISALLOWED_PATHS]
          : [...DISALLOWED_PATHS];
      expect([group.disallow].flat(), String(group.userAgent)).toEqual(
        expected,
      );
    }
    // No redirect-variant wildcard any more: the header in middleware.ts
    // keeps those out of the index instead.
    expect(DISALLOWED_PATHS).not.toContain("/*?redirect=");
  });

  it("lists no noindex page in the sitemap", () => {
    // Pages built with pageMetadata({ noIndex: true }) rather than
    // privatePageMetadata, which the walk above does not see.
    const noindex: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/^(layout|page)\.tsx$/.test(entry.name)) {
          const source = readFileSync(full, "utf8");
          const match = source.match(
            /pageMetadata\(\{[\s\S]*?path:\s*"([^"]+)"[\s\S]*?noIndex:\s*true/,
          );
          if (match) noindex.push(match[1]);
        }
      }
    };
    walk(APP_DIR);
    expect(noindex).toContain("/public-scans");
    const listed = new Set(PUBLIC_ROUTES.map((r) => r.path));
    expect(noindex.filter((p) => listed.has(p))).toEqual([]);
    expect(privateLayoutPaths().filter((p) => listed.has(p))).toEqual([]);
  });

  it("never disallows a route that is published as public and indexable", () => {
    const contradictions = PUBLIC_ROUTES.map((r) => r.path).filter((p) =>
      isDisallowed(p),
    );
    expect(contradictions).toEqual([]);
  });
});

/**
 * DOCS_NAV is the sidebar, the pager, the breadcrumb AND the sitemap's docs
 * entries (lib/seo/routes.ts derives DOCS_ROUTES from it). A nav entry with no
 * page under app/docs is therefore a 404 in the sidebar and a 404 published in
 * the sitemap at the same time, which is exactly the failure mode that made
 * AUDIT-014#doc-16 say "adding nav entries without the pages just ships 404s".
 */
describe("DOCS_NAV", () => {
  it("has a real page file behind every entry", () => {
    const missing = DOCS_PAGES.filter((page) => {
      const relative = page.href.replace(/^\/docs\/?/, "");
      const dir = relative
        ? join(APP_DIR, "docs", ...relative.split("/"))
        : join(APP_DIR, "docs");
      return !existsSync(join(dir, "page.tsx"));
    }).map((page) => page.href);
    expect(missing).toEqual([]);
  });
});

/**
 * A sitemap is a list of URLs we are asking a crawler to spend fetches on, so
 * an entry with no page behind it is worse than no entry at all: it burns crawl
 * budget on a 404 and, in enough quantity, is what makes Google stop trusting
 * the file. The docs half of that already has its own guard above; this is the
 * hand-listed half, which is the half a person edits.
 */
describe("sitemap coverage", () => {
  it("has a real page file behind every hand-listed route", () => {
    const missing = STATIC_PUBLIC_ROUTES.filter((route) => {
      const dir = join(APP_DIR, ...route.path.slice(1).split("/"));
      return !existsSync(join(dir, "page.tsx"));
    }).map((route) => route.path);
    expect(missing).toEqual([]);
  });

  it("has a dynamic page file behind every generated route family", () => {
    for (const segments of [
      ["checks", "[id]"],
      ["checks", "category", "[category]"],
      ["alternatives", "[competitor]"],
    ]) {
      expect(
        existsSync(join(APP_DIR, ...segments, "page.tsx")),
        segments.join("/"),
      ).toBe(true);
    }
  });

  it("publishes each URL exactly once", () => {
    const paths = PUBLIC_ROUTES.map((route) => route.path);
    expect(paths.length).toBe(new Set(paths).size);
  });
});

/**
 * The homepage is reachable at two URLs and only one of them may be indexed.
 *
 * "/" serves the home page with a 200 (app/page.tsx re-exports the landing
 * page), /landing serves the same page, both declare "/" as the canonical, and
 * the sitemap lists "/" only. It used to be a 308 from "/" to /landing with
 * /landing naming "/" as canonical: the redirect and the canonical pointed in
 * opposite directions. Nothing else in the repo pins these together, so this
 * does.
 */
describe("homepage canonicalisation", () => {
  const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

  it("serves the home page at / and canonicalises both URLs to /", () => {
    const root = read("app/page.tsx");
    expect(root).toContain(
      'export { default, metadata } from "./landing/page"',
    );
    expect(root).not.toMatch(/redirect\(/i);
    expect(read("app/landing/page.tsx")).toMatch(/path:\s*"\/",/);
    expect(read("middleware.ts")).not.toMatch(
      /redirect\(new URL\(ROUTES\.LANDING/,
    );
  });

  it("points every Home breadcrumb at /, not /landing", () => {
    const offenders: string[] = [];
    const walk = (dir: string) => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (/\.tsx?$/.test(entry.name)) {
          if (/path:\s*"\/landing"/.test(readFileSync(full, "utf8")))
            offenders.push(full);
        }
      }
    };
    for (const dir of ["app", "components", "lib"])
      walk(join(process.cwd(), dir));
    expect(offenders).toEqual([]);
  }, 30_000);

  it("lists that same URL in the sitemap, and not the one it renders at", () => {
    const urls = sitemapEntries(APP_URL).map((entry) => entry.url);
    expect(urls).toContain(`${APP_URL}/`);
    expect(urls).not.toContain(`${APP_URL}/landing`);
  });
});

/**
 * The sitemap used to stamp one `new Date()` on all ~820 entries, and the
 * route is force-static, so every deploy republished the whole sitemap
 * claiming each page had changed at the same instant (AUDIT-014#seo-16).
 * Google only honours lastmod when it is consistently accurate, so that cost
 * the sitemap its freshness signal entirely.
 */
describe("sitemap lastmod", () => {
  const DAY = /^\d{4}-\d{2}-\d{2}$/;
  const compileDate = new Date().toLocaleDateString("sv-SE");

  /** Where each family of route gets its date, written out independently of routes.ts. */
  function expectedDate(path: string): string | undefined {
    if (path === "/checks" || path === "/alternatives") return pageDate(path);
    if (path.startsWith("/checks/category/")) return pageDate(path);
    if (path.startsWith("/checks/")) return pageDate(path.slice(8));
    if (path.startsWith("/alternatives/")) return pageDate(path);
    if (path === "/legal/referral-program") return REFERRAL_TERMS_DATE;
    if (path.startsWith("/legal")) return TERMS_UPDATED_AT;
    if (path.startsWith("/docs")) return "2026-03-04";
    return undefined;
  }

  it("has a date in the committed map for every check, category and comparison page", () => {
    const missing = [
      ...getAllChecks().map((check) => check.id),
      ...SEO_CATEGORIES.map((c) => `/checks/category/${c}`),
      ...getAllAlternatives().map((a) => `/alternatives/${a.slug}`),
      "/checks",
      "/alternatives",
    ].filter((key) => !pageDate(key));
    expect(missing).toEqual([]);
  });

  it("gives every route a date from a named source or lists it in UNDATED_ROUTES, never both and never neither", () => {
    for (const route of PUBLIC_ROUTES) {
      // The changelog pages carry the newest release's date, and 4.0.0 is
      // "Unreleased" until the release is cut (routes-changelog.test.ts runs
      // both cases against mocked data).
      if (route.path.startsWith("/changelog")) continue;
      const undated = UNDATED_ROUTES.includes(route.path);
      const date = expectedDate(route.path);
      expect(route.lastModified, route.path).toBe(date);
      expect(undated, route.path).toBe(date === undefined);
    }
  });

  it("only lists undated routes that are real routes", () => {
    const paths = new Set(PUBLIC_ROUTES.map((r) => r.path));
    expect(UNDATED_ROUTES.filter((p) => !paths.has(p))).toEqual([]);
  });

  it("carries a plain day on every route, never a time of day or a date after the compile date", () => {
    for (const entry of sitemapEntries(APP_URL)) {
      if (entry.lastModified === undefined) continue;
      expect(entry.lastModified, entry.url).toMatch(DAY);
      expect(entry.lastModified <= compileDate, entry.url).toBe(true);
    }
  });

  it("leaves the pages with no data behind them undated", () => {
    const undated = sitemapEntries(APP_URL)
      .filter((e) => e.lastModified === undefined)
      .map((e) => e.url);
    expect(undated).toContain(`${APP_URL}/pricing`);
    expect(undated).toContain(`${APP_URL}/`);
  });

  it("publishes no changefreq or priority", () => {
    for (const route of PUBLIC_ROUTES) {
      expect(route).not.toHaveProperty("priority");
      expect(route).not.toHaveProperty("changeFrequency");
    }
  });
});
