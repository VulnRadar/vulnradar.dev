import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const { getEnabledInstanceChecks, invalidateInstanceChecksCache } =
  await import("@/lib/check-research/loader");
const { DEFINITION_VERSION } = await import("@/lib/check-research/definition");

const V1_ROW = JSON.parse(
  readFileSync(
    join(process.cwd(), "tests/fixtures/check-research/definition-v1.json"),
    "utf8",
  ),
);

beforeEach(() => {
  mockQuery.mockReset();
  invalidateInstanceChecksCache();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("getEnabledInstanceChecks", () => {
  it("reads only enabled, gated rows and returns their definitions", async () => {
    mockQuery.mockResolvedValue({ rows: [V1_ROW] });
    const checks = await getEnabledInstanceChecks();
    expect(checks.map((c) => c.id)).toEqual([V1_ROW.check_id]);
    const sql = mockQuery.mock.calls[0][0] as string;
    expect(sql).toMatch(/status = 'enabled'/);
    expect(sql).toMatch(/proposal = 'new'/);
    expect(sql).toMatch(/gate_hash = definition_hash/);
  });

  it("drops a row this release cannot run, and keeps the rest", async () => {
    mockQuery.mockResolvedValue({
      rows: [
        { ...V1_ROW, definition_version: DEFINITION_VERSION + 1 },
        { ...V1_ROW, check_id: "instance-x", definition: { id: "instance-x" } },
        V1_ROW,
      ],
    });
    const checks = await getEnabledInstanceChecks();
    expect(checks).toHaveLength(1);
  });

  it("serves a minute from the cache, then reads again", async () => {
    vi.useFakeTimers();
    mockQuery.mockResolvedValue({ rows: [V1_ROW] });
    await getEnabledInstanceChecks();
    await getEnabledInstanceChecks();
    expect(mockQuery).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(61_000);
    await getEnabledInstanceChecks();
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("reads again at once after an invalidation", async () => {
    mockQuery.mockResolvedValue({ rows: [V1_ROW] });
    await getEnabledInstanceChecks();
    invalidateInstanceChecksCache();
    mockQuery.mockResolvedValue({ rows: [] });
    expect(await getEnabledInstanceChecks()).toEqual([]);
    expect(mockQuery).toHaveBeenCalledTimes(2);
  });

  it("fails open: a failed read is no instance checks, never a thrown scan", async () => {
    mockQuery.mockRejectedValue(new Error("connection refused"));
    await expect(getEnabledInstanceChecks()).resolves.toEqual([]);
  });

  it("does not cache a failed read", async () => {
    mockQuery.mockRejectedValueOnce(new Error("down"));
    await getEnabledInstanceChecks();
    mockQuery.mockResolvedValue({ rows: [V1_ROW] });
    expect(await getEnabledInstanceChecks()).toHaveLength(1);
  });
});
