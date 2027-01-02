/**
 * RT-01 to RT-03: three rows that explained themselves in a hover-only title,
 * which a phone never shows and a screen reader does not reliably read.
 */
import { describe, expect, it, vi } from "vitest";

// The shared components read their words from the provider; no provider here,
// so the hooks answer from the English catalog.
vi.mock("next-intl", async (importOriginal) =>
  (await import("../shared/_intl")).englishIntl(await importOriginal()),
);

import { renderToStaticMarkup } from "react-dom/server";
import { SharesRow } from "@/components/shares/shares-row";
import { ScanTags } from "@/components/history/scan-tags";
import { AssetRowItem } from "@/components/assets/asset-row";
import type { AssetRow } from "@/components/assets/assets-types";

// The rows read their words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const share = (publiclyListed: boolean) => ({
  id: 1,
  url: "https://example.com",
  scannedAt: "2026-01-15T00:00:00.000Z",
  token: "t".repeat(64),
  expiresAt: null,
  publiclyListed,
  summary: { critical: 0, high: 0, medium: 0, low: 0, info: 0 },
  siteGrade: "B" as const,
  findings: [],
  findingsCount: 0,
});

function renderShare(publiclyListed: boolean) {
  return renderToStaticMarkup(
    <SharesRow
      share={share(publiclyListed)}
      revoking={false}
      togglingPubliclyListed={false}
      onRevoke={vi.fn()}
      onOpenShareModal={vi.fn()}
      onTogglePubliclyListed={vi.fn()}
    />,
  );
}

describe("RT-01 shares row", () => {
  it("explains the Public pill in a hint, not a title", () => {
    const html = renderShare(true);
    expect(html).toContain('aria-label="About public listing"');
    expect(html).toContain("public scans directory");
    expect(html).not.toContain('title="Listed in');
  });

  it("shows no hint on a share that is not listed", () => {
    expect(renderShare(false)).not.toContain("About public listing");
  });
});

type Tag = { tag: string; source: "auto" | "user" };

function renderTags(tags: Tag[], readOnly = false, showHint = true) {
  return renderToStaticMarkup(
    <ScanTags
      scanId={1}
      tags={tags}
      onAdd={vi.fn()}
      onRemove={vi.fn()}
      readOnly={readOnly}
      showHint={showHint}
    />,
  );
}

describe("RT-02 tag row", () => {
  it("names an auto tag as automatic for a screen reader, with no title", () => {
    const html = renderTags([{ tag: "wordpress", source: "auto" }]);
    expect(html).toContain('<span class="sr-only">Automatic tag: </span>');
    expect(html).toContain('aria-label="About automatic tags"');
    expect(html).not.toContain('title="Detected automatically');
  });

  it("puts one hint on the row however many auto tags there are", () => {
    const html = renderTags([
      { tag: "wordpress", source: "auto" },
      { tag: "php", source: "auto" },
      { tag: "staging", source: "user" },
    ]);
    expect(html.match(/About automatic tags/g)).toHaveLength(1);
    expect(html.match(/Automatic tag: /g)).toHaveLength(2);
  });

  it("shows no hint when every tag is the user's own", () => {
    const html = renderTags([{ tag: "staging", source: "user" }]);
    expect(html).not.toContain("About automatic tags");
    expect(html).not.toContain("Automatic tag: ");
  });

  it("drops the hint button where the row sits inside a link", () => {
    const html = renderTags(
      [{ tag: "wordpress", source: "auto" }],
      true,
      false,
    );
    expect(html).not.toContain("<button");
    expect(html).toContain("Automatic tag: ");
  });

  it("only offers dismissing to someone who can dismiss", () => {
    const tags: Tag[] = [{ tag: "wordpress", source: "auto" }];
    expect(renderTags(tags)).toContain("Dismiss one with its X");
    expect(renderTags(tags, true)).not.toContain("Dismiss one with its X");
  });
});

const BASE: AssetRow = {
  host: "app.example.com",
  scanCount: 2,
  latestScanId: 9,
  latestUrl: "https://app.example.com/",
  latestScannedAt: "2026-12-01T10:00:00Z",
  findingsCount: 0,
  summary: {},
  safetyRating: "safe",
  isPublic: false,
};

describe("RT-03 asset row", () => {
  it("says in its visible label where a private host opens", () => {
    const html = renderToStaticMarkup(
      <AssetRowItem asset={BASE} scope="mine" />,
    );
    expect(html).toContain("private, opens History");
    expect(html).not.toContain('title="Latest scan is private');
  });

  it("does not claim History on a list that is not the caller's scans", () => {
    const html = renderToStaticMarkup(
      <AssetRowItem asset={BASE} scope="all" />,
    );
    expect(html).not.toContain("opens History");
  });
});
