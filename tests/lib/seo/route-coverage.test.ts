/**
 * Every page under app/ is public and listed, private and noindex, or on a
 * short reviewed list with its reason. The site checks (scripts/ci/site-checks)
 * prove that against a booted build; this proves it from the source, so a new
 * route that is none of the three fails here, naming the route, before CI has
 * a build to look at.
 */
import { describe, it, expect } from "vitest";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DISALLOWED_PATHS, PUBLIC_ROUTES } from "@/lib/seo/routes";

const APP_DIR = join(process.cwd(), "app");

/** Pages that are neither listed nor noindex, each with why. */
const REVIEWED: Record<string, string> = {
  "/landing":
    "The same page as /, with / as its canonical, so it is never listed and never noindex.",
  "/verify-email":
    "A one-time-token page robots.txt disallows: a crawler fetching it could spend the token.",
  "/reset-password":
    "A one-time-token page robots.txt disallows: a crawler fetching it could spend the token.",
  "/unsubscribe":
    "A one-time-token page robots.txt disallows: a crawler fetching it could spend the token.",
  "/staff-invite/[token]":
    "A single-use invite page robots.txt disallows; every URL carries its token.",
  "/dev/mobile":
    "A development page: notFound() in a production build, and disallowed.",
  "/dev/modals":
    "A development page: notFound() in a production build, and disallowed.",
};

interface Page {
  route: string;
  /** The page file and every layout above it, as source text. */
  sources: string[];
}

const PAGE_FILE = /^page(\.dev)?\.tsx$/;

function walk(dir: string, segments: string[], layouts: string[], out: Page[]) {
  const entries = readdirSync(dir, { withFileTypes: true });
  const layoutFile = entries.find((e) => e.isFile() && e.name === "layout.tsx");
  const above = layoutFile
    ? [...layouts, readFileSync(join(dir, layoutFile.name), "utf8")]
    : layouts;
  for (const entry of entries) {
    if (entry.isFile() && PAGE_FILE.test(entry.name)) {
      out.push({
        route: `/${segments.join("/")}`,
        sources: [...above, readFileSync(join(dir, entry.name), "utf8")],
      });
    }
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    // A route group and a parallel route add nothing to the URL.
    const hidden = /^\(.*\)$/.test(entry.name) || entry.name.startsWith("@");
    walk(
      join(dir, entry.name),
      hidden ? segments : [...segments, entry.name],
      above,
      out,
    );
  }
}

const pages: Page[] = [];
walk(APP_DIR, [], [], pages);

/** A route pattern as a regex: [id] is one segment, [...rest] is the remainder. */
function matcher(route: string): RegExp {
  const source = route
    .split("/")
    .map((s) =>
      /^\[\.\.\..*\]$/.test(s)
        ? ".+"
        : /^\[.*\]$/.test(s)
          ? "[^/]+"
          : s.replace(/[.+*?^${}()|\\]/g, "\\$&"),
    )
    .join("/");
  return new RegExp(`^${source === "" ? "/" : source}$`);
}

const isDynamic = (route: string) => route.includes("[");
const NOINDEX = /privatePageMetadata\s*\(|\bnoIndex\b/;

/** Some page file serves `path`, a listed one (the check pages, the changelog) included. */
const served = (path: string) => pages.some((p) => matcher(p.route).test(path));

describe("every page under app/", () => {
  it("finds the pages it should", () => {
    expect(pages.length).toBeGreaterThan(80);
    expect(pages.some((p) => p.route === "/")).toBe(true);
    expect(pages.some((p) => p.route === "/checks/[id]")).toBe(true);
  });

  it("is public and listed, noindex, or on the reviewed list", () => {
    const stray = pages
      .filter((p) => {
        if (p.route in REVIEWED) return false;
        if (p.sources.some((s) => NOINDEX.test(s))) return false;
        if (isDynamic(p.route)) {
          const re = matcher(p.route);
          return !PUBLIC_ROUTES.some((r) => re.test(r.path));
        }
        return !PUBLIC_ROUTES.some((r) => r.path === p.route);
      })
      .map((p) => p.route)
      .sort();
    expect(
      stray,
      `Not in PUBLIC_ROUTES, not noindex through privatePageMetadata or noIndex, and not reviewed: ${stray.join(", ")}. List it, mark it noindex, or add it to REVIEWED with a reason.`,
    ).toEqual([]);
  });

  it("is not both listed and noindex", () => {
    const both = pages
      .filter(
        (p) =>
          !isDynamic(p.route) &&
          PUBLIC_ROUTES.some((r) => r.path === p.route) &&
          p.sources.some((s) => NOINDEX.test(s)),
      )
      .map((p) => p.route);
    expect(both).toEqual([]);
  });
});

describe("PUBLIC_ROUTES", () => {
  it("names only paths a page file serves", () => {
    const missing = PUBLIC_ROUTES.filter((r) => !served(r.path)).map(
      (r) => r.path,
    );
    expect(missing).toEqual([]);
  });

  it("covers the check, category, comparison and changelog families", () => {
    for (const prefix of [
      "/checks/category/",
      "/alternatives/",
      "/changelog/",
    ]) {
      expect(
        PUBLIC_ROUTES.some((r) => r.path.startsWith(prefix)),
        prefix,
      ).toBe(true);
    }
    expect(
      PUBLIC_ROUTES.some((r) => /^\/checks\/(?!category\/)[^/]+$/.test(r.path)),
    ).toBe(true);
    expect(
      PUBLIC_ROUTES.some((r) => /^\/changelog\/page\/\d+$/.test(r.path)),
    ).toBe(true);
  });
});

describe("the reviewed list", () => {
  it("names only pages that exist, so an entry cannot outlive its page", () => {
    for (const route of Object.keys(REVIEWED)) {
      expect(
        pages.some((p) => p.route === route),
        route,
      ).toBe(true);
    }
  });

  it("never lists a page that is already in the sitemap", () => {
    for (const route of Object.keys(REVIEWED)) {
      expect(
        PUBLIC_ROUTES.some((r) => r.path === route),
        route,
      ).toBe(false);
    }
  });

  it("holds the token and development pages only while robots.txt disallows them", () => {
    for (const route of Object.keys(REVIEWED).filter((r) => r !== "/landing")) {
      const concrete = route.replace(/\/\[.*$/, "");
      expect(
        DISALLOWED_PATHS.some((prefix) => concrete.startsWith(prefix)),
        route,
      ).toBe(true);
    }
  });

  it("keeps /landing on / as its canonical", () => {
    const source = readFileSync(join(APP_DIR, "landing", "page.tsx"), "utf8");
    expect(existsSync(join(APP_DIR, "page.tsx"))).toBe(true);
    expect(source).toMatch(/path:\s*"\/"/);
  });
});
