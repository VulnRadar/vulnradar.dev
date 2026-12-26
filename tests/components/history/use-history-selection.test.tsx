// @vitest-environment jsdom
/**
 * What select mode's bulk actions do to the rows. Each goes through the route
 * the single-row action uses, one row at a time, so the server's ownership
 * checks and the scan limit apply to every row.
 */
import "../../_helpers/dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useState } from "react";
import { useHistorySelection } from "@/components/history/use-history-selection";
import type { ScanRecord } from "@/components/history/history-types";
import { API } from "@/lib/config/client-constants";

const toast = vi.hoisted(() => vi.fn());
// The component reads its words from the catalog; no provider is mounted here.
vi.mock("next-intl", async (original) =>
  (await import("../../_helpers/intl-hooks")).intlHooks(await original()),
);

vi.mock("@/components/ui/use-toast", () => ({ useToast: () => ({ toast }) }));

const scan = (id: string): ScanRecord => ({
  id,
  url: `https://${id}.example.test/`,
  summary: {},
  findingsCount: 0,
  duration: 1,
  scannedAt: "2026-12-01T00:00:00Z",
});
const ROWS = ["a", "b", "c"].map(scan);

function setup(rows: ScanRecord[] = ROWS) {
  const addTag = vi.fn(async (_id: string | number, _tag: string) => null);
  const fetchHistory = vi.fn(async () => {});
  return renderHook(() => {
    const [scans, setScans] = useState(rows);
    const [total, setTotal] = useState(3);
    const [matched, setMatched] = useState(3);
    const selection = useHistorySelection({
      scans,
      setScans,
      setTotalScans: setTotal,
      setMatchedScans: setMatched,
      fetchHistory,
      addTag,
    });
    return { selection, scans, total, matched, addTag, fetchHistory };
  });
}

const fetchMock = vi.fn();
beforeEach(() => {
  toast.mockClear();
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

function pick(hook: ReturnType<typeof setup>, ...ids: string[]) {
  act(() => hook.result.current.selection.toggleMode());
  for (const id of ids) {
    act(() =>
      hook.result.current.selection.setOne(
        ROWS.find((r) => r.id === id) as ScanRecord,
        true,
      ),
    );
  }
}

describe("select mode", () => {
  it("has no selection until it is turned on, and Cancel clears it", () => {
    const hook = setup();
    expect(hook.result.current.selection.selectedIds).toBeNull();
    pick(hook, "a", "b");
    expect(hook.result.current.selection.selected.map((s) => s.id)).toEqual([
      "a",
      "b",
    ]);
    act(() => hook.result.current.selection.cancel());
    expect(hook.result.current.selection.selectedIds).toBeNull();
    expect(hook.result.current.selection.selected).toEqual([]);
  });

  it("deletes each ticked scan through its own route and updates the counts", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const hook = setup();
    pick(hook, "a", "c");
    await act(() => hook.result.current.selection.deleteSelected());

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      API.HISTORY_DELETE("a"),
      API.HISTORY_DELETE("c"),
    ]);
    expect(hook.result.current.scans.map((s) => s.id)).toEqual(["b"]);
    expect(hook.result.current.total).toBe(1);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({ variant: "success" }),
    );
  });

  it("deletes a site scan's pages before it, and reloads for pages left on screen", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const [site, page, unticked] = ["a", "b", "c"].map(scan);
    const hook = setup([
      site,
      { ...page, crawlPage: true },
      { ...unticked, crawlPage: true },
    ]);
    pick(hook, "a", "b");
    await act(() => hook.result.current.selection.deleteSelected());

    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      API.HISTORY_DELETE("b"),
      API.HISTORY_DELETE("a"),
    ]);
    expect(hook.result.current.fetchHistory).toHaveBeenCalledOnce();
  });

  it("keeps the rows that were refused and warns, instead of claiming success", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("{}", { status: 200 }))
      .mockResolvedValueOnce(new Response("{}", { status: 404 }));
    const hook = setup();
    pick(hook, "a", "b");
    await act(() => hook.result.current.selection.deleteSelected());
    expect(hook.result.current.scans.map((s) => s.id)).toEqual(["b", "c"]);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "warning",
        title: "Deleted 1 of 2 scans",
      }),
    );
  });

  it("throws when nothing was deleted, so the confirm dialog stays open with the reason", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 500 }));
    const hook = setup();
    pick(hook, "a");
    await expect(
      act(() => hook.result.current.selection.deleteSelected()),
    ).rejects.toThrow("Nothing was deleted");
    expect(hook.result.current.scans).toHaveLength(3);
  });

  it("stops rescanning at the daily limit instead of spending attempts on the rest", async () => {
    fetchMock
      .mockResolvedValueOnce(new Response("{}", { status: 202 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ error: "Daily limit reached." }), {
          status: 429,
        }),
      );
    const hook = setup();
    pick(hook, "a", "b", "c");
    await act(() => hook.result.current.selection.rescanSelected());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(toast).toHaveBeenCalledWith(
      expect.objectContaining({
        variant: "warning",
        title: "Started 1 of 3 rescans",
        description: "You have hit your scan limit for today.",
      }),
    );
  });

  it("tags every ticked scan and reports the reason when none took it", async () => {
    const hook = setup();
    pick(hook, "a", "b");
    await act(async () => {
      expect(await hook.result.current.selection.tagSelected("pci")).toBeNull();
    });
    expect(hook.result.current.addTag).toHaveBeenCalledTimes(2);

    hook.result.current.addTag.mockResolvedValue("Too long." as never);
    await act(async () => {
      expect(await hook.result.current.selection.tagSelected("x")).toBe(
        "Too long.",
      );
    });
  });
});

describe("what a selection can reach", () => {
  it("drops a ticked row once it leaves the screen, so Delete cannot take it unseen", async () => {
    fetchMock.mockResolvedValue(new Response("{}", { status: 200 }));
    const hook = renderHook(
      ({ visible }: { visible: ScanRecord[] }) =>
        useHistorySelection({
          scans: visible,
          setScans: vi.fn(),
          setTotalScans: vi.fn(),
          setMatchedScans: vi.fn(),
          fetchHistory: vi.fn(async () => {}),
          addTag: vi.fn(async () => null),
        }),
      { initialProps: { visible: ROWS } },
    );
    act(() => hook.result.current.toggleMode());
    act(() => hook.result.current.selectAll(ROWS));
    hook.rerender({ visible: [ROWS[0]] });
    expect(hook.result.current.selected.map((s) => s.id)).toEqual(["a"]);
    await act(() => hook.result.current.deleteSelected());
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      API.HISTORY_DELETE("a"),
    ]);
  });
});
