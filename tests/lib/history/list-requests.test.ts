import { describe, it, expect } from "vitest";
import type { ScanRecord } from "@/components/history/history-types";
import {
  IN_FLIGHT_GIVE_UP_MS,
  appendOlderRows,
  createRequestGate,
  hasInFlightScan,
  isAbort,
  mergeRefreshedRows,
  parseHistoryPage,
} from "@/lib/history/list-requests";

const NOW = Date.parse("2026-12-01T12:00:00Z");

function scan(id: string, over: Partial<ScanRecord> = {}): ScanRecord {
  return {
    id,
    url: `https://${id}.example.com`,
    summary: {},
    findings_count: 0,
    duration: 0,
    scanned_at: new Date(NOW - 60_000).toISOString(),
    status: "completed",
    ...over,
  };
}

describe("createRequestGate", () => {
  it("makes only the newest request current and aborts the one before it", () => {
    const gate = createRequestGate();
    const a = gate.begin();
    const b = gate.begin();
    expect(a.isCurrent()).toBe(false);
    expect(a.signal.aborted).toBe(true);
    expect(b.isCurrent()).toBe(true);
    expect(b.signal.aborted).toBe(false);
  });

  it("counts requests so a background refresh can tell it was overtaken", () => {
    const gate = createRequestGate();
    const before = gate.generation();
    gate.begin();
    expect(gate.generation()).not.toBe(before);
  });

  it("cancel aborts what is in flight and makes it stale", () => {
    const gate = createRequestGate();
    const a = gate.begin();
    gate.cancel();
    expect(a.signal.aborted).toBe(true);
    expect(a.isCurrent()).toBe(false);
  });
});

describe("isAbort", () => {
  it("recognises a fetch we cancelled and nothing else", () => {
    expect(isAbort(new DOMException("x", "AbortError"))).toBe(true);
    expect(isAbort(new TypeError("Failed to fetch"))).toBe(false);
    expect(isAbort(undefined)).toBe(false);
  });
});

describe("parseHistoryPage", () => {
  it("reads rows, the truncated flag and both counts", () => {
    expect(
      parseHistoryPage({
        scans: [scan("a")],
        truncated: true,
        total: 300,
        matched: 120,
      }),
    ).toMatchObject({ truncated: true, total: 300, matched: 120 });
  });

  it("falls back to the account total when an older server sends no matched", () => {
    const page = parseHistoryPage({ scans: [scan("a")], total: 7 });
    expect(page.matched).toBe(7);
    expect(page.truncated).toBe(false);
  });

  it("falls back to the row count when there is no total either, and survives a bad body", () => {
    expect(parseHistoryPage({ scans: [scan("a"), scan("b")] }).total).toBe(2);
    expect(parseHistoryPage(null)).toEqual({
      rows: [],
      truncated: false,
      total: 0,
      matched: 0,
    });
  });
});

describe("hasInFlightScan", () => {
  it("is true for a pending or running row and false for finished ones", () => {
    expect(hasInFlightScan([scan("a", { status: "pending" })], NOW)).toBe(true);
    expect(hasInFlightScan([scan("a", { status: "running" })], NOW)).toBe(true);
    expect(
      hasInFlightScan(
        [
          scan("a"),
          scan("b", { status: "failed" }),
          scan("c", { status: undefined }),
        ],
        NOW,
      ),
    ).toBe(false);
  });

  it("gives up on a row that has been pending longer than any scan can run", () => {
    const stuck = scan("a", {
      status: "pending",
      scanned_at: new Date(NOW - IN_FLIGHT_GIVE_UP_MS - 1).toISOString(),
    });
    expect(hasInFlightScan([stuck], NOW)).toBe(false);
  });

  it("keeps waiting on a row whose timestamp cannot be read", () => {
    expect(
      hasInFlightScan(
        [scan("a", { status: "running", scanned_at: "not a date" })],
        NOW,
      ),
    ).toBe(true);
  });
});

describe("mergeRefreshedRows", () => {
  it("replaces a known row with the fresh copy and keeps rows loaded further back", () => {
    const merged = mergeRefreshedRows(
      [scan("new", { status: "running" }), scan("old1"), scan("old2")],
      [scan("new", { status: "completed", findings_count: 3 }), scan("old1")],
    );
    expect(merged.map((r) => r.id)).toEqual(["new", "old1", "old2"]);
    expect(merged[0]).toMatchObject({ status: "completed", findings_count: 3 });
  });

  it("puts a row the list has not seen on the front", () => {
    const merged = mergeRefreshedRows(
      [scan("old")],
      [scan("fresh"), scan("old")],
    );
    expect(merged.map((r) => r.id)).toEqual(["fresh", "old"]);
  });
});

describe("appendOlderRows", () => {
  it("does not repeat a row the list already holds", () => {
    expect(
      appendOlderRows([scan("a"), scan("b")], [scan("b"), scan("c")]).map(
        (r) => r.id,
      ),
    ).toEqual(["a", "b", "c"]);
  });
});
