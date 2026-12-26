import { describe, it, expect, vi } from "vitest";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { CHANGELOG } from "@/lib/changelog/data";
import { APP_NAME, APP_URL } from "@/lib/config/constants";
import { metadata as page1Metadata } from "@/app/changelog/page";
import NumberedPage, {
  generateMetadata as pageMetadataFor,
} from "@/app/changelog/page/[page]/page";
import ReleasePage, {
  generateMetadata as releaseMetadataFor,
} from "@/app/changelog/[version]/page";
import { CHANGELOG_PAGE_COUNT } from "@/components/changelog/pagination";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);
vi.mock("next-intl/server", async () =>
  (await import("../../_helpers/intl-hooks")).intlServer(),
);

vi.mock("next/headers", () => ({
  headers: async () => new Map([["x-nonce", "test-nonce"]]),
}));

const params = <T extends object>(value: T) => ({
  params: Promise.resolve(value),
});

/** What next/navigation's redirect() and notFound() throw, by digest. */
async function digestOf(run: () => unknown): Promise<string> {
  try {
    await run();
  } catch (error) {
    return String((error as { digest?: string }).digest);
  }
  return "";
}

describe("the route files exist", () => {
  it.each([
    "app/changelog/page.tsx",
    "app/changelog/page/[page]/page.tsx",
    "app/changelog/[version]/page.tsx",
    "app/changelog/feed.xml/route.ts",
  ])("%s", (file) => {
    expect(existsSync(join(process.cwd(), file))).toBe(true);
  });
});

describe("page 1 metadata", () => {
  it("is canonical at /changelog, advertises the Atom feed and links to page 2", () => {
    expect(page1Metadata.alternates?.canonical).toBe(`${APP_URL}/changelog`);
    expect(page1Metadata.alternates?.types).toEqual({
      "application/atom+xml": `${APP_URL}/changelog/feed.xml`,
    });
    expect(page1Metadata.pagination).toEqual({
      previous: null,
      next: `${APP_URL}/changelog/page/2`,
    });
  });
});

describe("numbered pages", () => {
  it("page N exists, is self-canonical and links both ways", async () => {
    const meta = await pageMetadataFor(params({ page: "2" }));
    expect(meta.alternates?.canonical).toBe(`${APP_URL}/changelog/page/2`);
    expect(meta.pagination?.previous).toBe(`${APP_URL}/changelog`);
    expect(meta.pagination?.next).toBe(
      CHANGELOG_PAGE_COUNT > 2 ? `${APP_URL}/changelog/page/3` : null,
    );
    expect(meta.title).toContain("Page 2");
  });

  it("the last page has no next link", async () => {
    const meta = await pageMetadataFor(
      params({ page: String(CHANGELOG_PAGE_COUNT) }),
    );
    expect(meta.pagination?.next).toBeNull();
  });

  it("a page past the end is a 404", async () => {
    const digest = await digestOf(() =>
      NumberedPage(params({ page: String(CHANGELOG_PAGE_COUNT + 1) })),
    );
    expect(digest).toContain("404");
    expect(await pageMetadataFor(params({ page: "999" }))).toEqual({});
  });

  it("junk is a 404", async () => {
    for (const page of ["0", "abc", "02", "-1"]) {
      expect(
        await digestOf(() => NumberedPage(params({ page }))),
        page,
      ).toContain("404");
    }
  });

  it("page 1 has one address, so /changelog/page/1 redirects to it", async () => {
    const digest = await digestOf(() => NumberedPage(params({ page: "1" })));
    expect(digest).toContain("NEXT_REDIRECT");
    expect(digest).toContain("/changelog;");
  });
});

describe("release permalinks", () => {
  it("every release has a page with its product name and version in the title", async () => {
    for (const release of CHANGELOG) {
      const meta = await releaseMetadataFor(
        params({ version: release.version }),
      );
      expect(meta.title, release.version).toContain(
        `${APP_NAME} ${release.version}`,
      );
      expect(meta.alternates?.canonical).toBe(
        `${APP_URL}/changelog/${release.version}`,
      );
    }
  });

  it("renders a known release", async () => {
    const tree = await ReleasePage(params({ version: CHANGELOG[1].version }));
    expect(tree).toBeTruthy();
  });

  it("gives every release a description a search snippet can hold", async () => {
    for (const release of CHANGELOG) {
      const meta = await releaseMetadataFor(
        params({ version: release.version }),
      );
      const length = [...String(meta.description)].length;
      expect(length, release.version).toBeGreaterThanOrEqual(50);
      expect(length, release.version).toBeLessThanOrEqual(160);
    }
  });

  it("an unknown version is a 404", async () => {
    expect(
      await digestOf(() => ReleasePage(params({ version: "0.0.0" }))),
    ).toContain("404");
    expect(await releaseMetadataFor(params({ version: "0.0.0" }))).toEqual({});
  });

  it("a v-prefixed version redirects to the bare one", async () => {
    const digest = await digestOf(() =>
      ReleasePage(params({ version: `v${CHANGELOG[1].version}` })),
    );
    expect(digest).toContain("NEXT_REDIRECT");
    expect(digest).toContain(`/changelog/${CHANGELOG[1].version};`);
  });
});
