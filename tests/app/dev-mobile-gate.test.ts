/**
 * app/dev/mobile is the mobile lab: signed-in layouts rendered from fixtures.
 * It is development only for the same four independent reasons as the modal
 * workbench, and tests/app/dev-modals-gate.test.ts (which walks all of
 * app/dev) is the model. This file pins the lab's own copy of each layer, so
 * the lab cannot lose one while the modal workbench keeps the shared checks
 * green, and checks the fixtures still have the lengths that make the page
 * worth opening.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DISALLOWED_PATHS } from "@/lib/seo/routes";
import { PUBLIC_PATHS } from "@/lib/config/public-paths";
import { ROUTES } from "@/lib/config/client-constants";
import {
  LAB_CRAWL,
  LAB_DISCOVERY,
  LAB_FINDINGS,
  LAB_ISSUE,
  LAB_SCANS,
  LAB_SECTIONS,
  LAB_SHARES,
  LAB_TREND,
  LONG_FILE_PATH,
  LONG_FINDING_TITLE,
  LONG_HEADING_LENGTH,
  LONG_HEADING_URL,
  LONG_PATH_LENGTH,
  LONG_TITLE_LENGTH,
  LONG_URL,
  LONG_URL_LENGTH,
  RESULT_COUNT,
  TREND_POINT_COUNT,
} from "@/app/dev/mobile/fixtures";

const MOBILE_DIR = join(process.cwd(), "app", "dev", "mobile");
const PAGE = join(MOBILE_DIR, "page.dev.tsx");

function isPublicPath(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => {
    if (p === ROUTES.HOME || p === ROUTES.LANDING) return pathname === p;
    return pathname.startsWith(p);
  });
}

describe("app/dev/mobile is development only", () => {
  it("has its page, so the rest of this suite is not vacuous", () => {
    expect(existsSync(PAGE)).toBe(true);
  });

  it("names every route module in the folder with the dev-only extension", () => {
    const routeFiles = readdirSync(MOBILE_DIR).filter((f) =>
      /^(?:page|route|layout)\./.test(f),
    );
    expect(routeFiles.length).toBeGreaterThan(0);
    for (const f of routeFiles) {
      expect(f, `${f} would be a route in production`).toMatch(
        /^(?:page|route|layout)\.dev\.tsx$/,
      );
    }
  });

  it("only adds the dev-only extension outside production", () => {
    const config = readFileSync(join(process.cwd(), "next.config.mjs"), "utf8");
    expect(config).toMatch(
      /process\.env\.NODE_ENV === "production" \? \[\] : \["dev\.tsx"\]/,
    );
  });

  it("gates the page on NODE_ENV and calls notFound()", () => {
    const source = readFileSync(PAGE, "utf8");
    expect(source).toMatch(/process\.env\.NODE_ENV\s*===\s*["']production["']/);
    expect(source).toMatch(/notFound\(/);
  });

  it("keeps the lab behind a dynamic import, not a static one", () => {
    const source = readFileSync(PAGE, "utf8");
    expect(source).toMatch(/await import\(\s*["']\.\/lab["']\s*\)/);
    expect(source).not.toMatch(/^import .*from ["']\.\/lab["']/m);
  });

  it("is not a public path, so the middleware redirects anonymous visitors", () => {
    expect(isPublicPath("/dev/mobile")).toBe(false);
  });

  it("is disallowed in robots.txt", () => {
    expect(DISALLOWED_PATHS).toContain("/dev");
  });

  it("is not in the sitemap", async () => {
    const { sitemapEntries } = await import("@/lib/seo/sitemap-xml");
    for (const entry of sitemapEntries("https://example.test")) {
      expect(new URL(entry.url).pathname.startsWith("/dev")).toBe(false);
    }
  });
});

describe("the lab fixtures keep the lengths that broke a phone", () => {
  it("builds the long strings to their stated lengths", () => {
    expect(LONG_URL).toHaveLength(LONG_URL_LENGTH);
    expect(LONG_HEADING_URL).toHaveLength(LONG_HEADING_LENGTH);
    expect(LONG_FINDING_TITLE).toHaveLength(LONG_TITLE_LENGTH);
    expect(LONG_FILE_PATH).toHaveLength(LONG_PATH_LENGTH);
  });

  it("feeds each long string to the surface that broke on it", () => {
    expect(LAB_SHARES).toHaveLength(5);
    expect(LAB_SHARES.some((s) => s.url === LONG_URL)).toBe(true);
    expect(
      LAB_SCANS.filter((s) => s.url.length === LONG_URL_LENGTH).length,
    ).toBeGreaterThanOrEqual(3);
    expect(LAB_FINDINGS).toHaveLength(RESULT_COUNT);
    expect(LAB_FINDINGS[0].title).toHaveLength(LONG_TITLE_LENGTH);
    expect(LAB_ISSUE.location?.file).toHaveLength(LONG_PATH_LENGTH);
    expect(LAB_TREND).toHaveLength(TREND_POINT_COUNT);
  });

  it("gives the crawl and subdomain panels names too long for a phone", () => {
    expect(
      LAB_CRAWL.pages.filter((p) => p.url.length > 60).length,
    ).toBeGreaterThanOrEqual(2);
    expect(LAB_DISCOVERY.subdomains.some((s) => s.subdomain.length > 60)).toBe(
      true,
    );
  });

  it("lists nine sections with unique anchors that the lab renders", () => {
    const ids = LAB_SECTIONS.map((s) => s.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toHaveLength(9);
    const lab = readFileSync(join(MOBILE_DIR, "lab.tsx"), "utf8");
    for (const id of ids) expect(lab).toMatch(new RegExp(`\\b${id}:`));
  });
});
