// @vitest-environment jsdom
/**
 * Exporting the ticked rows goes through downloadBlob, which attaches the
 * anchor to the document before it clicks (a detached <a download> does not
 * reliably start a download in Firefox), and its CSV is escaped by the shared
 * escapeCsv rather than a second copy with a different rule.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import "../../_helpers/dom";
import { useHistorySelection } from "@/components/history/use-history-selection";
import { scansToCsv } from "@/components/history/history-export";
import type { ScanRecord } from "@/components/history/history-types";

// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("@/components/ui/use-toast", () => ({
  useToast: () => ({ toast: vi.fn() }),
}));

const scan = (over: Partial<ScanRecord> = {}): ScanRecord => ({
  id: "a",
  url: "https://a.example.test",
  summary: { high: 2 },
  findingsCount: 2,
  duration: 1,
  scannedAt: "2026-12-01T00:00:00Z",
  ...over,
});

afterEach(() => vi.restoreAllMocks());

describe("exportSelected", () => {
  it("clicks an anchor that is in the document, then takes it out", () => {
    URL.createObjectURL = vi.fn(() => "blob:test");
    URL.revokeObjectURL = vi.fn();
    let attachedAtClick: boolean | null = null;
    vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      attachedAtClick = this.isConnected;
    });

    const rows = [scan()];
    const { result } = renderHook(() =>
      useHistorySelection({
        scans: rows,
        setScans: vi.fn(),
        setTotalScans: vi.fn(),
        setMatchedScans: vi.fn(),
        fetchHistory: async () => {},
        addTag: vi.fn(),
      }),
    );
    act(() => result.current.setOne(rows[0], true));
    act(() => result.current.exportSelected());

    expect(attachedAtClick).toBe(true);
    expect(document.querySelector("a[download]")).toBeNull();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });
});

describe("the CSV cells", () => {
  it("quotes a bare carriage return so it cannot split the row", () => {
    const csv = scansToCsv([scan({ url: "https://a.test/x\ry" })]);
    expect(csv.split("\r\n")).toHaveLength(2);
    expect(csv).toContain('"https://a.test/x\ry"');
  });
});
