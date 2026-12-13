import { describe, it, expect } from "vitest";
import { sitemapEntries } from "@/lib/seo/sitemap-xml";
import { APP_URL } from "@/lib/config/constants";
import { CHANGELOG } from "@/lib/changelog/data";
import { CHANGELOG_PAGE_COUNT } from "@/components/changelog/pagination";

describe("sitemap.xml changelog entries", () => {
  const urls = sitemapEntries(APP_URL).map((entry) => entry.url);

  it("lists the changelog index once", () => {
    expect(urls.filter((u) => u === `${APP_URL}/changelog`)).toHaveLength(1);
  });

  it("lists every numbered page after the first", () => {
    for (let page = 2; page <= CHANGELOG_PAGE_COUNT; page++) {
      expect(urls).toContain(`${APP_URL}/changelog/page/${page}`);
    }
    expect(urls).not.toContain(`${APP_URL}/changelog/page/1`);
    expect(urls).not.toContain(
      `${APP_URL}/changelog/page/${CHANGELOG_PAGE_COUNT + 1}`,
    );
  });

  it("lists a permalink for every release", () => {
    for (const release of CHANGELOG) {
      expect(urls).toContain(`${APP_URL}/changelog/${release.version}`);
    }
  });

  it("dates a release by when it shipped, and leaves an unreleased one undated", () => {
    const entries = sitemapEntries(APP_URL);
    const shipped = CHANGELOG.find(
      (r) => !Number.isNaN(Date.parse(`${r.date} UTC`)),
    )!;
    const entry = (version: string) =>
      entries.find((e) => e.url === `${APP_URL}/changelog/${version}`)!;
    expect(entry(shipped.version).lastModified).toBe(
      new Date(`${shipped.date} UTC`).toISOString().slice(0, 10),
    );
    const unreleased = CHANGELOG.find((r) =>
      Number.isNaN(Date.parse(`${r.date} UTC`)),
    );
    if (unreleased)
      expect(entry(unreleased.version).lastModified).toBeUndefined();
  });

  it("has no duplicate URLs", () => {
    expect(new Set(urls).size).toBe(urls.length);
  });
});
