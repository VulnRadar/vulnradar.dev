// @vitest-environment jsdom
/**
 * The History list's data hook: polling while a scan is in flight, and the
 * rule that only the newest request may write the list.
 *
 * bug-ui-user-2: a pending or running row spun forever, because nothing ever
 * asked the server again. bug-ui-user-8 and perf-client-3: the last response
 * won, so a slow answer for "a" overwrote "ab" and a "Load older" page fetched
 * under one search was appended under another.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import "../../_helpers/dom";
import type { ScanRecord } from "@/components/history/history-types";
import {
  HISTORY_POLL_MS,
  useHistoryList,
} from "@/lib/history/use-history-list";

function scan(id: string, over: Partial<ScanRecord> = {}): ScanRecord {
  return {
    id,
    url: `https://${id}.example.com`,
    summary: {},
    findingsCount: 0,
    duration: 1,
    scannedAt: new Date().toISOString(),
    status: "completed",
    ...over,
  };
}

function body(
  scans: ScanRecord[],
  extra: Record<string, unknown> = {},
): Response {
  return new Response(
    JSON.stringify({
      scans,
      total: scans.length,
      matched: scans.length,
      truncated: false,
      ...extra,
    }),
    { status: 200, headers: { "Content-Type": "application/json" } },
  );
}

/** A fetch the test settles by hand, rejecting like fetch does when aborted. */
function deferred(signal?: AbortSignal) {
  let resolve!: (res: Response) => void;
  const promise = new Promise<Response>((res, rej) => {
    resolve = res;
    signal?.addEventListener("abort", () =>
      rej(new DOMException("aborted", "AbortError")),
    );
  });
  return { promise, resolve };
}

const fetchMock = vi.fn();
const onUnauthorized = vi.fn();

function mount(
  search = "",
  tag: string | null = null,
  paused = false,
  type: string | null = null,
) {
  return renderHook(
    (props: {
      search: string;
      tag: string | null;
      paused: boolean;
      type: string | null;
    }) => useHistoryList({ ...props, onUnauthorized }),
    { initialProps: { search, tag, paused, type } },
  );
}

beforeEach(() => {
  fetchMock.mockReset();
  onUnauthorized.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("the type filter", () => {
  it("asks the server for one target type", async () => {
    fetchMock.mockResolvedValue(body([scan("s1")]));
    const { result } = mount("", null, false, "rest-api");
    await act(async () => {
      await result.current.fetchHistory();
    });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/[?&]type=rest-api/);
  });
});

describe("polling for scans that are still running", () => {
  it("renders the finished scan without any user action and then stops polling", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(body([scan("s1", { status: "running" })]))
      .mockResolvedValueOnce(
        body([scan("s1", { status: "completed", findingsCount: 4 })]),
      );
    const { result } = mount();

    await act(async () => {
      await result.current.fetchHistory();
    });
    expect(result.current.scans[0].status).toBe("running");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HISTORY_POLL_MS);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(result.current.scans[0]).toMatchObject({
      status: "completed",
      findingsCount: 4,
    });
    expect(result.current.listError).toBeNull();

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HISTORY_POLL_MS * 5);
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("does not poll a list with nothing in flight", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(body([scan("s1")]));
    const { result } = mount();
    await act(async () => {
      await result.current.fetchHistory();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HISTORY_POLL_MS * 3);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("does not poll while a scan is open instead of the list", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(body([scan("s1", { status: "pending" })]));
    const { result } = mount("", null, true);
    await act(async () => {
      await result.current.fetchHistory();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HISTORY_POLL_MS * 3);
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("refetches the moment the tab becomes visible again", async () => {
    vi.useFakeTimers();
    fetchMock.mockResolvedValue(body([scan("s1", { status: "running" })]));
    const { result } = mount();
    await act(async () => {
      await result.current.fetchHistory();
    });

    let state: DocumentVisibilityState = "hidden";
    vi.spyOn(document, "visibilityState", "get").mockImplementation(
      () => state,
    );
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    const whileHidden = fetchMock.mock.calls.length;
    state = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    expect(fetchMock.mock.calls.length).toBe(whileHidden + 1);
  });

  it("keeps rows the user loaded with Load older when the refresh lands", async () => {
    vi.useFakeTimers();
    fetchMock
      .mockResolvedValueOnce(
        body([scan("s1", { status: "running" })], { truncated: true }),
      )
      .mockResolvedValueOnce(body([scan("old")]))
      .mockResolvedValueOnce(body([scan("s1", { status: "completed" })]));
    const { result } = mount();
    await act(async () => {
      await result.current.fetchHistory();
    });
    await act(async () => {
      await result.current.loadOlder();
    });
    expect(result.current.scans.map((s) => s.id)).toEqual(["s1", "old"]);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(HISTORY_POLL_MS);
    });
    expect(result.current.scans.map((s) => s.id)).toEqual(["s1", "old"]);
    expect(result.current.scans[0].status).toBe("completed");
  });

  it("does not let a refresh that was overtaken overwrite a newer list", async () => {
    vi.useFakeTimers();
    const refresh = deferred();
    fetchMock
      .mockResolvedValueOnce(body([scan("s1", { status: "running" })]))
      .mockReturnValueOnce(refresh.promise)
      .mockResolvedValueOnce(body([scan("fresh")]));
    const { result } = mount();
    await act(async () => {
      await result.current.fetchHistory();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(HISTORY_POLL_MS);
    });
    await act(async () => {
      await result.current.fetchHistory();
    });
    await act(async () => {
      refresh.resolve(body([scan("s1", { status: "running" })]));
    });
    expect(result.current.scans.map((s) => s.id)).toEqual(["fresh"]);
  });
});

describe("only the newest request writes the list", () => {
  it("leaves the rows for 'ab' when the slower answer for 'a' arrives last", async () => {
    const a = deferred();
    const ab = deferred();
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      const d = url.includes("q=ab") ? ab : a;
      init?.signal?.addEventListener("abort", () => undefined);
      return d.promise;
    });
    const { result, rerender } = mount("a");
    let first!: Promise<void>;
    act(() => {
      first = result.current.fetchHistory();
    });
    rerender({ search: "ab", tag: null, paused: false, type: null });
    let second!: Promise<void>;
    act(() => {
      second = result.current.fetchHistory();
    });

    await act(async () => {
      ab.resolve(body([scan("ab-row")], { total: 1 }));
      await second;
    });
    await act(async () => {
      a.resolve(body([scan("a-row-1"), scan("a-row-2")], { total: 2 }));
      await first;
    });

    expect(result.current.scans.map((s) => s.id)).toEqual(["ab-row"]);
    expect(result.current.totalScans).toBe(1);
  });

  it("aborts the request it replaces", async () => {
    const signals: AbortSignal[] = [];
    fetchMock.mockImplementation((_url: string, init?: RequestInit) => {
      signals.push(init!.signal!);
      return deferred(init?.signal ?? undefined).promise;
    });
    const { result } = mount();
    act(() => void result.current.fetchHistory());
    act(() => void result.current.fetchHistory());
    expect(signals[0].aborted).toBe(true);
    expect(signals[1].aborted).toBe(false);
    expect(result.current.listError).toBeNull();
  });

  it("appends nothing when the search changed while Load older was in flight", async () => {
    fetchMock.mockResolvedValueOnce(
      body([scan("a1")], { truncated: true, total: 5, matched: 5 }),
    );
    const { result, rerender } = mount("a");
    await act(async () => {
      await result.current.fetchHistory();
    });

    const older = deferred();
    fetchMock.mockReturnValueOnce(older.promise);
    let loading!: Promise<void>;
    act(() => {
      loading = result.current.loadOlder();
    });
    expect(fetchMock.mock.calls.at(-1)?.[0]).toContain("offset=1");

    rerender({ search: "b", tag: null, paused: false, type: null });
    fetchMock.mockResolvedValueOnce(body([scan("b1")], { total: 1 }));
    await act(async () => {
      await result.current.fetchHistory();
    });
    await act(async () => {
      older.resolve(body([scan("a2-older")]));
      await loading;
    });

    expect(result.current.scans.map((s) => s.id)).toEqual(["b1"]);
    expect(result.current.loadingOlder).toBe(false);
  });

  it("sends the search and tag it was given on the first request", async () => {
    fetchMock.mockResolvedValue(body([]));
    const { result } = mount("foo", "prod");
    await act(async () => {
      await result.current.fetchHistory();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain("q=foo");
    expect(url).toContain("tag=prod");
  });

  it("routes a 401 to the login handler instead of an error", async () => {
    fetchMock.mockResolvedValueOnce(new Response("{}", { status: 401 }));
    const { result } = mount();
    await act(async () => {
      await result.current.fetchHistory();
    });
    expect(onUnauthorized).toHaveBeenCalledTimes(1);
    expect(result.current.listError).toBeNull();
  });
});
