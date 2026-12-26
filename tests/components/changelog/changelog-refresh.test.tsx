/**
 * The changelog as mocked (changelog.html, changelog-release.html): a release
 * card with a plain mono version and a Latest or Highlights tag, outlined type
 * chips in a list, the dot form on the release's own page, a condensed card
 * that previews its first group, a rail beside the release, and a numbered
 * pager that is still plain links.
 */
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { createTranslator } from "next-intl";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { CHANGELOG } from "@/lib/changelog/data";
import {
  ChangelogRelease,
  CONDENSED_PREVIEW_ITEMS,
  groupByCategory,
} from "@/components/changelog/changelog-release";
import { ReleaseRail } from "@/components/changelog/release-rail";
import {
  ChangelogPager,
  pageWindow,
} from "@/components/changelog/changelog-pager";
import {
  isOversizeRelease,
  releaseSlug,
  shortReleaseDate,
} from "@/components/changelog/release-meta";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const big = CHANGELOG.find(isOversizeRelease)!;
const small = CHANGELOG.find(
  (r, i) => i > 0 && !isOversizeRelease(r) && r.changes.length >= 8,
)!;

describe("a condensed release card", () => {
  const html = renderToStaticMarkup(
    <ChangelogRelease release={big} isLatest />,
  );

  it("previews the first group and links to the rest of it", () => {
    const first = groupByCategory(big.changes)[0];
    const words = CATALOG.en.changelog.category[first.category];
    expect(html).toContain(words.label);
    for (const change of first.items.slice(0, CONDENSED_PREVIEW_ITEMS)) {
      expect(html).toContain(change.label);
    }
    if (first.items.length > CONDENSED_PREVIEW_ITEMS) {
      const more = createTranslator({
        locale: "en",
        messages: CATALOG.en,
        namespace: "changelog",
      })(`category.${first.category}.showMore`, {
        count: first.items.length - CONDENSED_PREVIEW_ITEMS,
      });
      expect(html).toContain(more);
    }
  });

  it("offers Read all as the primary action and a permalink beside it", () => {
    expect(html).toContain(`Read all ${big.changes.length} changes`);
    expect(html).toContain("data-primary-action");
    expect(html).toContain(`href="#${releaseSlug(big.version)}"`);
    expect(html).toContain("Permalink");
  });

  it("tags the latest release and keeps the version a plain mono link", () => {
    expect(html).toContain("Latest");
    expect(html).toContain(`href="/changelog/${big.version}"`);
    // The version used to be a filled chip; it is text now.
    const version = /<a aria-label="Open version[^>]*class="([^"]*)"/.exec(
      html,
    )?.[1];
    expect(version).toBeDefined();
    expect(version).not.toMatch(/\bbg-/);
  });

  it("keeps the product name and version in the heading for a screen reader", () => {
    expect(html).toContain(`VulnRadar ${big.version}:`);
    expect(html).toMatch(/<span class="sr-only">/);
  });
});

describe("type counts", () => {
  it("are outlined chips in a list and link to their group", () => {
    const html = renderToStaticMarkup(
      <ChangelogRelease release={small} isLatest={false} />,
    );
    expect(html).toContain("rounded-md border border-border");
    expect(html).toContain(`href="#${releaseSlug(small.version)}-`);
    expect(html).not.toContain("lg:hidden");
  });

  it("are the dot, bold count and label on the release's own page, below lg", () => {
    const html = renderToStaticMarkup(
      <ChangelogRelease release={small} isLatest={false} full />,
    );
    expect(html).toContain("lg:hidden");
    expect(html).toContain("h-2 w-2 shrink-0 rounded-full");
    expect(html).toContain("Link to version");
  });
});

describe("ReleaseRail", () => {
  it("lists every group of the release with its count", () => {
    const html = renderToStaticMarkup(<ReleaseRail release={small} />);
    for (const group of groupByCategory(small.changes)) {
      expect(html).toContain(
        `href="#${releaseSlug(small.version)}-${group.category}"`,
      );
      expect(html).toContain(
        CATALOG.en.changelog.category[group.category].label.replaceAll(
          "&",
          "&amp;",
        ),
      );
    }
    expect(html).toContain("hidden lg:block");
  });
});

describe("pageWindow", () => {
  it("shows the first, the last and the current page with its neighbours", () => {
    expect(pageWindow(1, 15)).toEqual([1, 2, "gap", 15]);
    expect(pageWindow(8, 15)).toEqual([1, "gap", 7, 8, 9, "gap", 15]);
    expect(pageWindow(15, 15)).toEqual([1, "gap", 14, 15]);
    expect(pageWindow(2, 4)).toEqual([1, 2, 3, 4]);
  });
});

describe("the numbered pager", () => {
  const html = renderToStaticMarkup(<ChangelogPager page={3} pageCount={9} />);

  it("marks the current page and keeps rel on the neighbours", () => {
    expect(html).toMatch(/aria-current="page"[^>]*>3</);
    expect(html).toContain('rel="prev"');
    expect(html).toContain('rel="next"');
  });

  it("has every control at least 36px square", () => {
    expect(html).toContain("h-9 min-w-9");
  });
});

describe("shortReleaseDate", () => {
  it("abbreviates a dated release and leaves Unreleased alone", () => {
    expect(shortReleaseDate("September 8, 2026")).toBe("Sep 8");
    expect(shortReleaseDate("Unreleased")).toBe("Unreleased");
  });
});
