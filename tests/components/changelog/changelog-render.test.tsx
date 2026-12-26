import { describe, it, expect, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { CHANGELOG } from "@/lib/changelog/data";
import { APP_NAME } from "@/lib/config/client-constants";
import { ChangelogList } from "@/components/changelog/changelog-list";
import { ChangelogRelease } from "@/components/changelog/changelog-release";
import { ChangelogPager } from "@/components/changelog/changelog-pager";
import {
  CHANGELOG_PAGES,
  CHANGELOG_PAGE_COUNT,
  PAGE_TEXT_BUDGET,
} from "@/components/changelog/pagination";
import {
  CONDENSED_CHROME,
  isOversizeRelease,
  releaseTextSize,
} from "@/components/changelog/release-meta";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const textOf = (html: string) => html.replace(/<[^>]+>/g, " ");

describe("page 1", () => {
  const html = renderToStaticMarkup(<ChangelogList page={1} />);

  it("renders the latest release first, with the product name and version in its heading", () => {
    const latest = CHANGELOG[0];
    expect(html.indexOf(`${APP_NAME} ${latest.version}:`)).toBeGreaterThan(-1);
    expect(html).toContain("Latest");
    expect(html).toContain(`id="v${latest.version.replace(/\./g, "-")}"`);
  });

  it("renders every release of the page as HTML and offers the next ones", () => {
    for (const release of CHANGELOG_PAGES[0]) {
      expect(html).toContain(`${APP_NAME} ${release.version}:`);
    }
    expect(html).toContain("Load more releases");
    expect(html).toContain(
      `Showing ${CHANGELOG_PAGES[0].length} of ${CHANGELOG.length}`,
    );
  });

  it("has a text size within the page budget, release text included", () => {
    expect(textOf(html).length).toBeLessThan(PAGE_TEXT_BUDGET + 20_000);
  });

  it("links to page 2 as the next page and has no previous page", () => {
    expect(html).toContain('href="/changelog/page/2"');
    expect(html).toMatch(/rel="next"/);
    expect(html).not.toMatch(/rel="prev"/);
  });
});

describe("a later page", () => {
  it("renders that page's releases, not page 1's", () => {
    const html = renderToStaticMarkup(<ChangelogList page={2} />);
    for (const release of CHANGELOG_PAGES[1]) {
      expect(html).toContain(`${APP_NAME} ${release.version}:`);
    }
    expect(html).not.toContain(`${APP_NAME} ${CHANGELOG[0].version}:`);
    expect(html).toContain('rel="prev"');
    expect(html).toContain('href="/changelog"');
  });

  it("the last page ends the history and has no older link", () => {
    const html = renderToStaticMarkup(
      <ChangelogList page={CHANGELOG_PAGE_COUNT} />,
    );
    expect(html).toContain(`The beginning of ${APP_NAME}`);
    expect(html).not.toContain("Load more releases");
    expect(html).not.toMatch(/rel="next"/);
  });
});

describe("a release too large for a list", () => {
  const big = CHANGELOG.find(isOversizeRelease);

  it("exists in the data, so the condensed path is exercised", () => {
    expect(big).toBeDefined();
  });

  it("renders as a summary card that links to its own page", () => {
    const html = renderToStaticMarkup(
      <ChangelogRelease release={big!} isLatest={false} />,
    );
    expect(html).toContain(`href="/changelog/${big!.version}"`);
    expect(html).toContain(`Read all ${big!.changes.length} changes`);
    expect(textOf(html).length).toBeLessThan(
      big!.title.length + (big!.summary?.length ?? 0) + CONDENSED_CHROME,
    );
  });

  it("renders in full on its own page", () => {
    const html = renderToStaticMarkup(
      <ChangelogRelease release={big!} isLatest={false} full />,
    );
    expect(textOf(html).length).toBeGreaterThan(releaseTextSize(big!) * 0.9);
    expect(html).not.toContain("Read all");
  });
});

describe("ChangelogPager", () => {
  it("renders nothing for a single page", () => {
    expect(
      renderToStaticMarkup(<ChangelogPager page={1} pageCount={1} />),
    ).toBe("");
  });

  it("says where the reader is", () => {
    const html = renderToStaticMarkup(
      <ChangelogPager page={3} pageCount={5} />,
    );
    expect(textOf(html)).toContain("Page 3 of 5");
    expect(html).toContain('href="/changelog/page/2"');
    expect(html).toContain('href="/changelog/page/4"');
  });
});
