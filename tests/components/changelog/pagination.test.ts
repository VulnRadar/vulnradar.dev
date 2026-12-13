import { describe, it, expect } from "vitest";
import { CHANGELOG, type Release } from "@/lib/changelog/data";
import {
  CHANGELOG_PAGES,
  CHANGELOG_PAGE_COUNT,
  INITIAL_BATCH,
  PAGE_MAX_RELEASES,
  PAGE_TEXT_BUDGET,
  changelogPageHref,
  findReleaseIndex,
  pageStartIndex,
  paginate,
  parsePageParam,
  releaseHref,
} from "@/components/changelog/pagination";
import {
  INLINE_RELEASE_MAX,
  isOversizeRelease,
  listingTextSize,
  releaseTextSize,
} from "@/components/changelog/release-meta";

function fake(version: string, chars: number): Release {
  return {
    version,
    date: "January 1, 2026",
    title: "t",
    highlights: false,
    changes: [
      {
        icon: CHANGELOG[0].changes[0].icon,
        label: "",
        desc: "x".repeat(chars),
      },
    ],
  };
}

describe("paginate", () => {
  it("caps a page at PAGE_MAX_RELEASES", () => {
    const pages = paginate(
      Array.from({ length: 9 }, (_, i) => fake(`1.0.${i}`, 10)),
    );
    expect(pages.map((p) => p.length)).toEqual([
      PAGE_MAX_RELEASES,
      PAGE_MAX_RELEASES,
      1,
    ]);
  });

  it("starts a new page rather than overflow the text budget", () => {
    const big = INLINE_RELEASE_MAX - 1;
    const pages = paginate([fake("1", big), fake("2", big), fake("3", big)]);
    expect(pages.map((p) => p.map((r) => r.version))).toEqual([
      ["1", "2"],
      ["3"],
    ]);
  });

  it("condenses a release bigger than a page, so it does not eat the page", () => {
    const pages = paginate([fake("1", PAGE_TEXT_BUDGET * 3), fake("2", 10)]);
    expect(pages.flat().map((r) => r.version)).toEqual(["1", "2"]);
    expect(pages[0]).toHaveLength(2);
  });

  it("gives no pages for no releases", () => {
    expect(paginate([])).toEqual([]);
  });
});

describe("the real history", () => {
  it("is covered by the pages exactly once and in order", () => {
    expect(CHANGELOG_PAGES.flat().map((r) => r.version)).toEqual(
      CHANGELOG.map((r) => r.version),
    );
  });

  it("has unique versions, so each one can be a URL", () => {
    expect(new Set(CHANGELOG.map((r) => r.version)).size).toBe(
      CHANGELOG.length,
    );
  });

  it("puts the latest release first on page 1", () => {
    expect(CHANGELOG_PAGES[0][0]).toBe(CHANGELOG[0]);
    expect(pageStartIndex(1)).toBe(0);
  });

  it("has a last page, and the start index of each page lines up", () => {
    expect(CHANGELOG_PAGE_COUNT).toBe(CHANGELOG_PAGES.length);
    expect(CHANGELOG_PAGE_COUNT).toBeGreaterThan(1);
    const last = CHANGELOG_PAGE_COUNT;
    expect(pageStartIndex(last) + CHANGELOG_PAGES[last - 1].length).toBe(
      CHANGELOG.length,
    );
  });

  it("keeps every page under the text budget unless it is a single release", () => {
    for (const releases of CHANGELOG_PAGES) {
      const size = releases.reduce((n, r) => n + listingTextSize(r), 0);
      if (releases.length > 1)
        expect(size).toBeLessThanOrEqual(PAGE_TEXT_BUDGET);
    }
  });

  // perf-4: Googlebot reads the first 2 MB of a page, and the 4.0.0 block
  // alone is 250,000 characters. Page 1 is what a crawler fetches first.
  it("keeps the text of page 1 (INITIAL_BATCH releases) under about 100,000 characters", () => {
    const rendered = CHANGELOG.slice(0, INITIAL_BATCH).reduce(
      (n, r) => n + listingTextSize(r),
      0,
    );
    expect(INITIAL_BATCH).toBeGreaterThan(0);
    expect(rendered).toBeLessThanOrEqual(PAGE_TEXT_BUDGET);
  });

  it("condenses a release too big to inline, and only those", () => {
    for (const release of CHANGELOG) {
      expect(isOversizeRelease(release)).toBe(
        releaseTextSize(release) > INLINE_RELEASE_MAX,
      );
      if (isOversizeRelease(release)) {
        expect(listingTextSize(release)).toBeLessThan(releaseTextSize(release));
      }
    }
  });
});

describe("addresses", () => {
  it("page 1 is /changelog, later pages are /changelog/page/N", () => {
    expect(changelogPageHref(1)).toBe("/changelog");
    expect(changelogPageHref(3)).toBe("/changelog/page/3");
  });

  it("a release permalink resolves back to its release", () => {
    for (const [i, release] of CHANGELOG.entries()) {
      expect(releaseHref(release.version)).toBe(
        `/changelog/${release.version}`,
      );
      expect(findReleaseIndex(release.version)).toBe(i);
    }
    expect(findReleaseIndex("0.0.0-nope")).toBe(-1);
  });

  it("accepts only plain page numbers that exist", () => {
    expect(parsePageParam("1")).toBe(1);
    expect(parsePageParam(String(CHANGELOG_PAGE_COUNT))).toBe(
      CHANGELOG_PAGE_COUNT,
    );
    for (const bad of [
      "0",
      "01",
      "-1",
      "2.5",
      "abc",
      "",
      "1e3",
      String(CHANGELOG_PAGE_COUNT + 1),
      "9".repeat(30),
    ]) {
      expect(parsePageParam(bad), bad).toBeNull();
    }
  });
});
