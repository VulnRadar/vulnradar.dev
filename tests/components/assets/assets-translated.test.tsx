/**
 * The assets surface reads its words from the catalog, so a German reader
 * gets German on the table header, a row, the stats and the empty state.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { setIntlLocale } from "../../_helpers/intl-hooks";
import type { AssetRow } from "@/components/assets/assets-types";
import { AssetRowItem } from "@/components/assets/asset-row";
import { AssetsEmptyState } from "@/components/assets/assets-empty-state";
import { AssetsStats } from "@/components/assets/assets-stats";
import { AssetsTable } from "@/components/assets/assets-table";
import { AssetsTruncatedNotice } from "@/components/assets/assets-truncated-notice";

vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

const ROW: AssetRow = {
  host: "app.example.com",
  scanCount: 2,
  latestScanId: 9,
  latestUrl: "https://app.example.com/",
  latestScannedAt: "2026-12-01T10:00:00Z",
  findingsCount: 0,
  summary: {},
  safetyRating: "unsafe",
  isPublic: false,
};

afterEach(() => setIntlLocale("en"));

describe("the assets surface in German", () => {
  it("translates the table header and a row", () => {
    setIntlLocale("de");
    const html = renderToStaticMarkup(
      <AssetsTable assets={[ROW]} scope="mine" />,
    );
    expect(html).toContain("Zuletzt gescannt");
    expect(html).toContain("2 Scans");
    expect(html).toContain("Ausnutzbar");
    expect(html).toContain("privat, öffnet den Verlauf");
    expect(html).not.toContain("Last scanned");
    expect(html).not.toContain(">private");
  });

  it("translates a single row, the stats, the empty state and the cap notice", () => {
    setIntlLocale("de");
    expect(
      renderToStaticMarkup(<AssetRowItem asset={ROW} scope="all" />),
    ).toContain("0 Befunde");
    expect(renderToStaticMarkup(<AssetsStats assets={[ROW]} />)).toContain(
      "Hosts nach Ergebnis",
    );
    expect(
      renderToStaticMarkup(
        <AssetsEmptyState
          hasAssets={false}
          hasFilter={false}
          hasResults={false}
          onClearFilter={() => {}}
        />,
      ),
    ).toContain("Noch keine Assets");
    expect(
      renderToStaticMarkup(
        <AssetsTruncatedNotice scope="mine" shown={500} totalHosts={812} />,
      ),
    ).toContain("812 Hosts");
  });
});
