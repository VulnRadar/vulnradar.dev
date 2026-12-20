// @vitest-environment jsdom
/**
 * Ledger 6k4: the select bar is a neutral panel edge, not a blue bar, and the
 * severity filter's icon is ascending level bars, not a shield. Select mode
 * keeps its actions, and a ticked row is the only thing that changes colour.
 */
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import "../../_helpers/dom";
import { Intl } from "../../_helpers/intl";
import { HistorySelectBar } from "@/components/history/history-select-bar";
import { HistoryFilters } from "@/components/history/history-filters";
import { HistoryStats } from "@/components/history/history-stats";
import { scansToCsv } from "@/components/history/history-export";
import { DEFAULT_HISTORY_QUERY } from "@/components/history/history-filter-utils";
import type { ScanRecord } from "@/components/history/history-types";

function bar(over: Partial<Parameters<typeof HistorySelectBar>[0]> = {}) {
  const props = {
    count: 2,
    pageCount: 7,
    busy: false,
    onSelectAll: vi.fn(),
    onClearSelection: vi.fn(),
    onRescan: vi.fn(),
    onAddTag: vi.fn(),
    onExport: vi.fn(),
    onDelete: vi.fn(),
    onCancel: vi.fn(),
    ...over,
  };
  render(
    <Intl>
      <HistorySelectBar {...props} />
    </Intl>,
  );
  return props;
}

describe("the history select bar", () => {
  it("is a neutral panel edge with no brand blue on the bar", () => {
    bar();
    const el = screen.getByTestId("history-select-bar");
    expect(el.className).toContain("border-border");
    expect(el.className).toContain("bg-card");
    expect(el.className).not.toMatch(/primary|blue|sky/);
  });

  it("keeps the four bulk actions and Cancel, and says how many are ticked", () => {
    const props = bar();
    expect(screen.getByText("2 selected")).toBeTruthy();
    for (const name of ["Rescan", "Add tag", "Export", "Delete", "Cancel"]) {
      fireEvent.click(screen.getByRole("button", { name }));
    }
    expect(props.onRescan).toHaveBeenCalledTimes(1);
    expect(props.onAddTag).toHaveBeenCalledTimes(1);
    expect(props.onExport).toHaveBeenCalledTimes(1);
    expect(props.onDelete).toHaveBeenCalledTimes(1);
    expect(props.onCancel).toHaveBeenCalledTimes(1);
  });

  it("holds the actions that change data closed until something is ticked", () => {
    bar({ count: 0 });
    for (const name of ["Rescan", "Add tag", "Export", "Delete"]) {
      expect(
        (screen.getByRole("button", { name }) as HTMLButtonElement).disabled,
      ).toBe(true);
    }
  });
});

describe("the history filter row", () => {
  function mount(onToggleSelect = vi.fn(), selecting = false) {
    render(
      <Intl>
        <HistoryFilters
          query={DEFAULT_HISTORY_QUERY}
          onChange={vi.fn()}
          allTags={[]}
          selecting={selecting}
          onToggleSelect={onToggleSelect}
        />
      </Intl>,
    );
    return onToggleSelect;
  }

  it("draws the severity filter with level bars, never a shield", () => {
    mount();
    const trigger = screen.getByRole("combobox", {
      name: /Filter scan history by severity/,
    });
    const svg = trigger.parentElement?.querySelector("svg");
    expect(svg?.getAttribute("class")).toContain("lucide-level-bars");
    expect(svg?.querySelectorAll("path")).toHaveLength(3);
    expect(document.body.innerHTML).not.toContain("lucide-shield");
  });

  it("has a Select toggle that reports its pressed state", () => {
    const toggle = mount(vi.fn(), true);
    const button = screen.getByRole("button", { name: "Select" });
    expect(button.getAttribute("aria-pressed")).toBe("true");
    fireEvent.click(button);
    expect(toggle).toHaveBeenCalledTimes(1);
  });
});

describe("the history summary", () => {
  const scan = (over: Partial<ScanRecord>): ScanRecord => ({
    id: "a",
    url: "https://a.example.test/",
    summary: {},
    findingsCount: 0,
    duration: 1,
    scannedAt: "2026-12-01T00:00:00Z",
    ...over,
  });

  it("reads clean and findings as parts of one whole, hosts and findings beside them", () => {
    render(
      <Intl>
        <HistoryStats
          scans={[
            scan({ id: "1" }),
            scan({ id: "2", url: "https://b.example.test/", findingsCount: 4 }),
          ]}
        />
      </Intl>,
    );
    expect(screen.getByText("came back clean")).toBeTruthy();
    expect(screen.getByText("had findings")).toBeTruthy();
    expect(screen.getByText("findings total")).toBeTruthy();
    expect(screen.getByText("hosts scanned")).toBeTruthy();
  });
});

describe("the CSV of ticked rows", () => {
  it("neutralises a URL that a spreadsheet would run as a formula", () => {
    const csv = scansToCsv([
      {
        id: "x",
        url: '=HYPERLINK("https://evil.test")',
        summary: { critical: 1 },
        findingsCount: 1,
        duration: 1,
        scannedAt: "2026-12-01T00:00:00Z",
        tags: [{ tag: "pci-scope", source: "user" }],
      },
    ]);
    const [, row] = csv.split("\r\n");
    expect(row.startsWith(`"'=HYPERLINK(`)).toBe(true);
    expect(row).toContain("pci-scope");
  });
});
