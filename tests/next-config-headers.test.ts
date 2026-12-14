import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { getPathMatch } from "next/dist/shared/lib/router/utils/path-match";
import nextConfig from "../next.config.mjs";

/**
 * Cache-Control on the brand images in public/.
 *
 * Next serves public/ files with `public, max-age=0`, which made every page
 * view revalidate the favicon and touch icon. The rule lives in next.config's
 * headers(), so this evaluates it and matches the sources with Next's own
 * matcher (path-to-regexp, which rejects patterns such as `(?:...)` at build
 * time, something a plain regex test would not notice).
 */

const WANT = "public, max-age=86400, stale-while-revalidate=604800";
const ROOT = path.resolve(__dirname, "..");

type Rule = {
  source: string;
  headers: { key: string; value: string }[];
};

async function rules(): Promise<Rule[]> {
  return (await nextConfig.headers!()) as Rule[];
}

async function cacheControlFor(pathname: string): Promise<string[]> {
  const out: string[] = [];
  for (const rule of await rules()) {
    if (!getPathMatch(rule.source)(pathname)) continue;
    for (const h of rule.headers) {
      if (h.key === "Cache-Control") out.push(h.value);
    }
  }
  return out;
}

describe("next.config headers() for public brand images", () => {
  it.each([
    "/favicon.svg",
    "/favicon.png",
    "/favicon.ico",
    "/icon-192.png",
    "/icon-512.png",
    "/icon.svg",
    "/apple-touch-icon.png",
    "/extension/on-page-card.png",
    "/extension/scan-finished-notification.png",
  ])(
    "%s is cached for a day with a week of stale-while-revalidate",
    async (p) => {
      expect(await cacheControlFor(p)).toEqual([WANT]);
    },
  );

  it.each([
    "/",
    "/landing",
    "/og-image.png",
    "/email-logo.png",
    "/api/v3/scan",
    "/extension",
    "/extension/nested/x.png",
    "/extension/readme.txt",
    "/icons/anything.png",
    "/docs-search-index.json",
  ])("%s gets no Cache-Control from this config", async (p) => {
    expect(await cacheControlFor(p)).toEqual([]);
  });

  it("covers every favicon, icon and extension screenshot that exists in public/", async () => {
    const names = [
      ...fs
        .readdirSync(path.join(ROOT, "public"))
        .filter((f) => /^(favicon\.|icon|apple-touch-icon\.)/.test(f))
        .map((f) => `/${f}`),
      ...fs
        .readdirSync(path.join(ROOT, "public/extension"))
        .filter((f) => f.endsWith(".png"))
        .map((f) => `/extension/${f}`),
    ];
    expect(names.length).toBeGreaterThan(5);
    return Promise.all(names.map(cacheControlFor)).then((all) => {
      all.forEach((got, i) => expect(got, names[i]).toEqual([WANT]));
    });
  });
});

describe("next.config headers() for social card images", () => {
  async function robotsFor(pathname: string): Promise<string[]> {
    const out: string[] = [];
    for (const rule of await rules()) {
      if (!getPathMatch(rule.source)(pathname)) continue;
      for (const h of rule.headers)
        if (h.key === "X-Robots-Tag") out.push(h.value);
    }
    return out;
  }

  it.each([
    "/opengraph-image",
    "/twitter-image",
    "/checks/hsts-missing/opengraph-image",
    "/docs/api/opengraph-image",
  ])("%s is kept out of the index", async (p) => {
    expect(await robotsFor(p)).toEqual(["noindex"]);
  });

  it.each(["/", "/checks/hsts-missing", "/checks/opengraph-image-missing"])(
    "%s is not",
    async (p) => {
      expect(await robotsFor(p)).toEqual([]);
    },
  );
});

describe("next.config redirects()", () => {
  it("sends the removed IntelliRadar comparison to the comparisons index", async () => {
    const rows = await nextConfig.redirects!();
    expect(rows).toContainEqual({
      source: "/alternatives/intelliradar",
      destination: "/alternatives",
      permanent: true,
    });
  });
});
