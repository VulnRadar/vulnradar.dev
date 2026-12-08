import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Vulnerability } from "@/lib/scanner/types";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const {
  applyCheckOverrides,
  invalidateCheckOverridesCache,
  overriddenCheckIds,
  readCheckOverrides,
  snapshotCheckOverrides,
} = await import("@/lib/scanner/check-overrides");

function finding(overrides: Partial<Vulnerability> = {}): Vulnerability {
  return {
    id: "missing-hsts--abc123",
    title: "Missing HSTS header",
    severity: "high",
    category: "headers",
    description: "d",
    evidence: "e",
    riskImpact: "r",
    explanation: "x",
    fixSteps: [],
    codeExamples: [],
    confidence: 90,
    ...overrides,
  };
}

function active(rows: { check_id: string; action: string }[]) {
  mockQuery.mockResolvedValue({ rows });
}

beforeEach(() => {
  mockQuery.mockReset();
  invalidateCheckOverridesCache();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("applyCheckOverrides", () => {
  it("drops every finding of a suppressed check and keeps the rest", async () => {
    active([{ check_id: "missing-hsts", action: "suppress" }]);
    const hsts = finding();
    const other = finding({ id: "cors-wildcard--def456", title: "CORS" });

    const out = await applyCheckOverrides([hsts, other]);

    expect(out).toEqual([other]);
    expect(out[0]).toBe(other);
  });

  it("shows an info-override check's findings as info and keeps them", async () => {
    active([{ check_id: "missing-hsts", action: "info" }]);
    const hsts = finding();

    const out = await applyCheckOverrides([hsts]);

    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      id: hsts.id,
      title: hsts.title,
      severity: "info",
      confidence: 90,
    });
    // A new object: the input finding is never mutated.
    expect(hsts.severity).toBe("high");
  });

  it("keeps the worst-first order after demoting a finding", async () => {
    active([{ check_id: "missing-hsts", action: "info" }]);
    const out = await applyCheckOverrides([
      finding({ severity: "critical" }),
      finding({ id: "cors-wildcard--1", severity: "medium" }),
      finding({ id: "x-frame--2", severity: "low" }),
    ]);
    // The critical one is the HSTS finding, so it drops below low.
    expect(out.map((f) => f.severity)).toEqual(["medium", "low", "info"]);
  });

  it("changes nothing for a check with no override", async () => {
    active([{ check_id: "something-else", action: "suppress" }]);
    const findings = [finding()];
    const out = await applyCheckOverrides(findings);
    expect(out[0]).toBe(findings[0]);
  });

  it("changes nothing when no override is in force", async () => {
    active([]);
    const findings = [finding()];
    expect(await applyCheckOverrides(findings)).toBe(findings);
  });

  it("asks only for rows that have not expired, so an expired override is ignored", async () => {
    active([]);
    await applyCheckOverrides([finding()]);
    expect(String(mockQuery.mock.calls[0][0])).toContain("expires_at > now()");
  });

  it("ignores a row with an action it does not know", async () => {
    active([{ check_id: "missing-hsts", action: "delete-everything" }]);
    const findings = [finding()];
    const out = await applyCheckOverrides(findings);
    expect(out).toHaveLength(1);
    expect(out[0].severity).toBe("high");
  });

  it("reads the table once a minute, not once a scan", async () => {
    vi.useFakeTimers();
    active([{ check_id: "missing-hsts", action: "suppress" }]);

    await applyCheckOverrides([finding()]);
    await applyCheckOverrides([finding()]);
    expect(mockQuery).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(61_000);
    // The override has expired by now: the next read finds nothing.
    active([]);
    const out = await applyCheckOverrides([finding()]);
    expect(mockQuery).toHaveBeenCalledTimes(2);
    expect(out).toHaveLength(1);
  });

  it("fails open: a failed read means no overrides and the scan goes on", async () => {
    mockQuery.mockRejectedValue(new Error("check_overrides missing"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const findings = [finding()];
      expect(await applyCheckOverrides(findings)).toBe(findings);
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it("leaves an empty list alone without touching the database", async () => {
    const empty: Vulnerability[] = [];
    expect(await applyCheckOverrides(empty)).toBe(empty);
    expect(mockQuery).not.toHaveBeenCalled();
  });
});

describe("the stored snapshot of the overrides a scan ran under", () => {
  it("snapshots the active overrides by check id", async () => {
    active([
      { check_id: "missing-hsts", action: "suppress" },
      { check_id: "cors-wildcard", action: "info" },
    ]);
    expect(await snapshotCheckOverrides()).toEqual({
      "missing-hsts": "suppress",
      "cors-wildcard": "info",
    });
  });

  it("snapshots nothing when the read fails", async () => {
    mockQuery.mockRejectedValue(new Error("no such table"));
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await snapshotCheckOverrides()).toEqual({});
    } finally {
      spy.mockRestore();
    }
  });

  it("reads a stored result_meta, ignoring anything malformed", () => {
    expect(
      readCheckOverrides({
        checkOverrides: { a: "suppress", b: "info", c: "delete" },
      }),
    ).toEqual({ a: "suppress", b: "info" });
    expect(readCheckOverrides(null)).toEqual({});
    expect(readCheckOverrides({ checkOverrides: "x" })).toEqual({});
    expect(readCheckOverrides({})).toEqual({});
  });

  it("unions the check ids of the scans being compared", () => {
    expect([
      ...overriddenCheckIds({ a: "info" }, undefined, { b: "suppress" }),
    ]).toEqual(["a", "b"]);
  });
});
