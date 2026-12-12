// @vitest-environment jsdom
/**
 * The history surface in German: its words come from the catalog, not from the
 * component. Rendered through a real provider, so a key that is missing or
 * mistyped would show as a dotted path and fail here.
 */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import "../../_helpers/dom";
import { CATALOG } from "@/lib/i18n/messages/catalog";
import { HistoryScanRow } from "@/components/history/history-scan-row";
import { HistoryFilters } from "@/components/history/history-filters";
import { HistorySelectBar } from "@/components/history/history-select-bar";
import { HistoryEmptyState } from "@/components/history/history-empty-state";
import { HistoryStats } from "@/components/history/history-stats";
import { DEFAULT_HISTORY_QUERY } from "@/components/history/history-filter-utils";
import type { ScanRecord } from "@/components/history/history-types";

const de = CATALOG.de.history;

function inGerman(node: React.ReactNode) {
  return render(
    <NextIntlClientProvider locale="de" messages={CATALOG.de} timeZone="UTC">
      {node}
    </NextIntlClientProvider>,
  ).container;
}

const scan = (over: Partial<ScanRecord> = {}): ScanRecord => ({
  id: "a".repeat(32),
  url: "https://shop.example.test/cart",
  summary: { high: 2, low: 1 },
  findingsCount: 3,
  duration: 1,
  scannedAt: "2026-12-01T00:00:00Z",
  status: "completed",
  ...over,
});

describe("history in German", () => {
  it("reads a scan row from the catalog", () => {
    const html = inGerman(
      <HistoryScanRow
        scan={scan({ incomplete: true, findingsCount: 0, summary: {} })}
        onView={vi.fn()}
        onRescan={vi.fn()}
        onAddTag={vi.fn()}
        onRemoveTag={vi.fn()}
        rescanning={false}
      />,
    ).innerHTML;
    expect(html).toContain(de.statePartial);
    expect(html).toContain(de.rowActionsLabel);
    expect(html).not.toContain("Partly checked");
    expect(html).not.toContain("Scan actions");
  });

  it("names the filters and the select control", () => {
    const html = inGerman(
      <HistoryFilters
        query={DEFAULT_HISTORY_QUERY}
        onChange={vi.fn()}
        allTags={["staging"]}
        onToggleSelect={vi.fn()}
      />,
    ).innerHTML;
    for (const text of [
      de.searchLabel,
      de.tagFilterAll,
      de.severityFilterAny,
      de.sortNewest,
      de.selectMode,
    ]) {
      expect(html).toContain(text);
    }
    expect(html).not.toContain("Any severity");
  });

  it("words the select bar and its count", () => {
    const html = inGerman(
      <HistorySelectBar
        count={2}
        pageCount={5}
        busy={false}
        onSelectAll={vi.fn()}
        onClearSelection={vi.fn()}
        onRescan={vi.fn()}
        onAddTag={vi.fn()}
        onExport={vi.fn()}
        onDelete={vi.fn()}
        onCancel={vi.fn()}
      />,
    ).textContent;
    expect(html).toContain("2 ausgewählt");
    expect(html).toContain(de.rescan);
    expect(html).not.toContain("selected");
  });

  it("words the empty states and the stats", () => {
    expect(
      inGerman(
        <HistoryEmptyState
          hasScans={false}
          hasFilters={false}
          hasResults={false}
          onClearFilters={vi.fn()}
        />,
      ).textContent,
    ).toContain(de.emptyNoneTitle);
    const stats = inGerman(<HistoryStats scans={[scan()]} />).textContent;
    expect(stats).toContain(de.statsFindingsTotal);
    expect(stats).not.toContain("findings total");
  });
});
