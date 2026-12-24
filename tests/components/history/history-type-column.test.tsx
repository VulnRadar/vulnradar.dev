// @vitest-environment jsdom
/**
 * The history list's type column and filter. The column replaced "Source": the
 * type is a short label (a dash when the scan was never classified), and where
 * the scan was started from moved to the icon's tooltip. The filter is part of
 * the query like the others, so it round-trips through the address bar.
 */
import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { HistoryScanRow } from "@/components/history/history-scan-row";
import { HistoryFilters } from "@/components/history/history-filters";
import {
  DEFAULT_HISTORY_QUERY,
  activeFilterCount,
  filterHistory,
  historyQueryFromParams,
  historyQueryToParams,
  type HistoryQuery,
} from "@/components/history/history-filter-utils";
import type { ScanRecord } from "@/components/history/history-types";

type Row = ScanRecord & { targetType?: string | null; scanType?: string };

const scan = (id: string, over: Partial<Row> = {}): Row => ({
  id,
  url: `https://${id}.example.test/`,
  summary: {},
  findingsCount: 0,
  duration: 1,
  scannedAt: "2026-12-01T00:00:00Z",
  status: "completed",
  ...over,
});

function mountRow(row: Row) {
  return render(
    <Intl>
      <HistoryScanRow
        scan={row}
        onView={vi.fn()}
        onRescan={vi.fn()}
        onAddTag={vi.fn()}
        onRemoveTag={vi.fn()}
        rescanning={false}
      />
    </Intl>,
  );
}

describe("the type column", () => {
  it.each([
    ["website", "Website"],
    ["spa", "App"],
    ["static-site", "Static"],
    ["rest-api", "API"],
    ["graphql", "GraphQL"],
    ["openapi-api", "OpenAPI"],
    ["grpc-web", "gRPC"],
    ["mail-only", "Mail"],
    ["dns-only", "DNS"],
    ["redirect-only", "Redirect"],
  ])("shows %s as %s", (targetType, label) => {
    const { container } = mountRow(scan("a", { targetType }));
    expect(container.querySelector("[data-history-type]")!.textContent).toBe(
      label,
    );
  });

  it("shows a dash, read aloud as not classified, for a scan with no type", () => {
    const { container } = mountRow(scan("a"));
    const cell = container.querySelector("[data-history-type]")!;
    expect(cell.textContent).toBe("-");
    expect(cell.querySelector("[role=img]")!.getAttribute("aria-label")).toBe(
      "Not classified",
    );
  });

  it("shows Repo for a repository scan", () => {
    const { container } = mountRow(scan("a", { scanType: "github" }));
    expect(container.querySelector("[data-history-type]")!.textContent).toBe(
      "Repo",
    );
  });

  it("keeps the source as the icon's tooltip", () => {
    const api = mountRow(scan("a", { source: "api" }));
    expect(
      api.container.querySelector("[title='Started with an API key']"),
    ).toBeTruthy();
    api.unmount();
    const web = mountRow(scan("b", { source: "web" }));
    expect(
      web.container.querySelector("[title='Started from the web app']"),
    ).toBeTruthy();
  });
});

describe("the type filter", () => {
  const rows = [
    scan("a", { targetType: "rest-api" }),
    scan("b", { targetType: "website" }),
    scan("c"),
  ];
  const q = (type: HistoryQuery["type"]): HistoryQuery => ({
    ...DEFAULT_HISTORY_QUERY,
    type,
  });
  const ids = (list: ScanRecord[]) => list.map((s) => s.id).sort();

  it("narrows to one type, to unclassified scans, or not at all", () => {
    expect(ids(filterHistory(rows, q("rest-api")))).toEqual(["a"]);
    expect(ids(filterHistory(rows, q("unclassified")))).toEqual(["c"]);
    expect(ids(filterHistory(rows, q("any")))).toEqual(["a", "b", "c"]);
  });

  it("round-trips through the URL, and an unknown value is no filter", () => {
    const written = historyQueryToParams(q("graphql"));
    expect(written.type).toBe("graphql");
    expect(
      historyQueryFromParams(
        (name) => (written as Record<string, string | null>)[name],
      ).type,
    ).toBe("graphql");
    expect(historyQueryToParams(DEFAULT_HISTORY_QUERY).type).toBeNull();
    expect(
      historyQueryFromParams((n) => (n === "type" ? "soap" : null)).type,
    ).toBe("any");
    expect(
      historyQueryFromParams((n) => (n === "type" ? "unclassified" : null))
        .type,
    ).toBe("unclassified");
  });

  it("counts as an active filter", () => {
    expect(activeFilterCount(q("dns-only"))).toBe(1);
    expect(activeFilterCount(DEFAULT_HISTORY_QUERY)).toBe(0);
  });

  it("is a dropdown that shows the type in force", () => {
    render(
      <Intl>
        <HistoryFilters query={q("rest-api")} onChange={vi.fn()} allTags={[]} />
      </Intl>,
    );
    const trigger = screen.getByRole("combobox", {
      name: /Filter scan history by type/,
    }) as HTMLSelectElement;
    expect(trigger.selectedOptions[0]?.textContent).toContain("REST API");
  });
});
