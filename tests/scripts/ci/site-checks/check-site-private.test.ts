import { describe, it, expect } from "vitest";
import { PRIVATE_PAGES } from "../../../../scripts/ci/site-checks/check-site.mjs";
import { SITE, good, has, page, run } from "./fixtures/site";

/**
 * Every public page indexable and listed, every private one not: a page that
 * is open to a crawler but missing from the sitemap, a private page that is
 * open and indexable, robots.txt hiding a noindex, and the Sitemap: line.
 */

describe("PRIVATE_PAGES", () => {
  it("is the list of pages that must never be indexed", () => {
    expect([...PRIVATE_PAGES]).toEqual([
      "/dashboard",
      "/admin",
      "/history",
      "/profile",
      "/compare",
      "/assets",
      "/attack-surface",
      "/teams",
      "/repos",
      "/shares",
      "/credits",
      "/checkout/success",
      "/badge",
      "/public-scans",
      "/forgot-password",
      "/host/example.com",
      "/shared/x",
      "/login?redirect=%2Fdashboard",
    ]);
  });
});

describe("private-page-indexable", () => {
  const bare = (p: string) => p.split("?")[0];

  it.each(PRIVATE_PAGES as string[])(
    "reports %s when it answers 200 with no noindex",
    async (p) => {
      const { result } = await run({
        ...good(),
        [bare(p)]: page(bare(p), { hreflang: null }),
      });
      expect(has(result.findings, p, "private-page-indexable")).toBe(true);
    },
  );

  it.each(PRIVATE_PAGES as string[])(
    "accepts %s as a redirect, a 404, a noindex meta and an X-Robots-Tag",
    async (p) => {
      const variants: Record<string, Record<string, unknown>> = {
        redirect: {
          [bare(p)]: () => ({ status: 307, headers: { location: "/login" } }),
        },
        meta: {
          [bare(p)]: page(bare(p), { robots: "noindex", hreflang: null }),
        },
        header: {
          [bare(p)]: () => ({
            headers: { "x-robots-tag": "noindex, nofollow" },
            body: page(bare(p), { hreflang: null }),
          }),
        },
      };
      for (const routes of Object.values(variants)) {
        const { result } = await run({ ...good(), ...routes } as Parameters<
          typeof run
        >[0]);
        expect(has(result.findings, p, "private-page-indexable")).toBe(false);
      }
      const pages = good();
      delete pages[bare(p)];
      if (bare(p) !== "/login") {
        const { result } = await run(pages);
        expect(has(result.findings, p, "private-page-indexable")).toBe(false);
      }
    },
  );

  it("reads a private page the way a crawler does, so a noindex that only streams into the body for a browser still counts", async () => {
    const { site } = await run(good());
    expect(
      site.hits
        .filter((h) => h.url === "/dashboard")
        .every((h) => h.ua.includes("Googlebot")),
    ).toBe(true);
  });
});

describe("robots-blocks-noindex", () => {
  it("reports /shared/ and /host/ when robots.txt disallows them, which would hide their noindex", async () => {
    const robots = `User-agent: *\nAllow: /\nDisallow: /shared/\nDisallow: /host/\nSitemap: ${SITE}/sitemap.xml\n`;
    const { result } = await run(good(), { robots });
    expect(has(result.findings, "/shared/x", "robots-blocks-noindex")).toBe(
      true,
    );
    expect(
      has(result.findings, "/host/example.com", "robots-blocks-noindex"),
    ).toBe(true);
    expect(has(result.findings, "/dashboard", "robots-blocks-noindex")).toBe(
      false,
    );
  });

  it("is clean when robots.txt leaves them crawlable", async () => {
    const { result } = await run(good());
    expect(
      result.findings.filter((f) => f.rule === "robots-blocks-noindex"),
    ).toEqual([]);
  });
});

describe("sitemap-missing", () => {
  const withLink = (route: unknown, key = "/gem") => ({
    ...good(),
    "/": page("/", { links: ["/good", "/other", key] }),
    [key]: route,
  });

  it("reports an indexable page that names itself as canonical and is not in the sitemap", async () => {
    const { result } = await run(
      withLink(page("/gem")) as Parameters<typeof run>[0],
      {
        sitemapPaths: ["/", "/good", "/other"],
      },
    );
    expect(has(result.findings, "/gem", "sitemap-missing")).toBe(true);
  });

  it("is clean when the page is listed", async () => {
    const { result } = await run(
      withLink(page("/gem")) as Parameters<typeof run>[0],
    );
    expect(has(result.findings, "/gem", "sitemap-missing")).toBe(false);
  });

  it.each<[string, unknown]>([
    ["is noindex", page("/gem", { robots: "noindex" })],
    [
      "is noindex by header",
      () => ({ headers: { "x-robots-tag": "noindex" }, body: page("/gem") }),
    ],
    [
      "has another page as its canonical",
      page("/gem", { canonical: `${SITE}/` }),
    ],
    ["redirects", () => ({ status: 308, headers: { location: "/good" } })],
    [
      "is not HTML",
      () => ({ headers: { "content-type": "application/json" }, body: "{}" }),
    ],
  ])("leaves out a linked page that %s", async (_name, route) => {
    const { result } = await run(withLink(route) as Parameters<typeof run>[0], {
      sitemapPaths: ["/", "/good", "/other"],
    });
    expect(has(result.findings, "/gem", "sitemap-missing")).toBe(false);
  });

  it("asks for the linked page as Googlebot", async () => {
    const { site } = await run(
      withLink(page("/gem")) as Parameters<typeof run>[0],
      {
        sitemapPaths: ["/", "/good", "/other"],
      },
    );
    expect(
      site.hits
        .filter((h) => h.url === "/gem")
        .every((h) => h.ua.includes("Googlebot")),
    ).toBe(true);
  });
});

describe("robots-sitemap-line", () => {
  const robotsWith = (line: string) => `User-agent: *\nAllow: /\n${line}\n`;

  it("accepts the sitemap's own origin plus /sitemap.xml", async () => {
    const { result } = await run(good(), {
      robots: robotsWith(`Sitemap: ${SITE}/sitemap.xml`),
    });
    expect(has(result.findings, "/robots.txt", "robots-sitemap-line")).toBe(
      false,
    );
  });

  it.each([
    ["another origin", "Sitemap: https://other.example.test/sitemap.xml"],
    ["another path", `Sitemap: ${SITE}/sitemap_index.xml`],
    ["a relative path", "Sitemap: /sitemap.xml"],
    ["http instead of https", "Sitemap: http://site.example.test/sitemap.xml"],
    ["no line", "# nothing"],
  ])("reports %s", async (_name, line) => {
    const { result } = await run(good(), { robots: robotsWith(line) });
    expect(has(result.findings, "/robots.txt", "robots-sitemap-line")).toBe(
      true,
    );
  });
});
