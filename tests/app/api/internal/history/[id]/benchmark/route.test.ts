/**
 * GET /api/internal/history/[id]/benchmark reads exactly as far as the scan
 * itself does: the owner, or a team the scan is shared with. A stranger and a
 * missing id get the same 404, and no answer ever carries another host.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

const mockResolveScanRow = vi.fn();
vi.mock("@/lib/history/resolve-scan", () => ({
  resolveScanRow: (...args: unknown[]) => mockResolveScanRow(...args),
}));

const mockAccess = vi.fn();
vi.mock("@/lib/teams/scan-teams", () => ({
  getScanResourceAccess: (...args: unknown[]) => mockAccess(...args),
}));

const { GET } = await import("@/app/api/internal/history/[id]/benchmark/route");
const { __resetBenchmarkCacheForTests } =
  await import("@/lib/scanner/benchmark");

const call = (id = "abc123") =>
  GET(
    new NextRequest(`http://localhost/api/internal/history/${id}/benchmark`),
    { params: Promise.resolve({ id }) },
  );

const scan = (meta: Record<string, unknown>) => ({
  id: 5,
  user_id: 1,
  team_id: null,
  url: "https://mine.example/",
  status: "completed",
  result_meta: meta,
});

const distribution = (n: number) => ({
  rows: Array.from({ length: n }, (_, i) => ({ score: i % 10 })),
});

beforeEach(() => {
  mockQuery.mockReset();
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: 1 });
  mockResolveScanRow.mockReset();
  mockAccess.mockReset();
  mockAccess.mockResolvedValue({ canRead: true, canWrite: true });
  __resetBenchmarkCacheForTests();
});

describe("GET /api/internal/history/[id]/benchmark", () => {
  it("answers 401 without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
    expect(mockResolveScanRow).not.toHaveBeenCalled();
  });

  it("answers 404 for an id that does not exist", async () => {
    mockResolveScanRow.mockResolvedValue(null);
    expect((await call()).status).toBe(404);
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("answers a stranger the same 404 and computes nothing", async () => {
    mockGetSession.mockResolvedValue({ userId: 99 });
    mockResolveScanRow.mockResolvedValue(scan({ dangerScore: 2 }));
    mockAccess.mockResolvedValue({ canRead: false, canWrite: false });

    const res = await call();

    expect(res.status).toBe(404);
    expect(mockAccess).toHaveBeenCalledWith(
      99,
      expect.objectContaining({ id: 5 }),
    );
    expect(mockQuery).not.toHaveBeenCalled();
  });

  it("gives the owner a percentile and a rounded sample, nothing else", async () => {
    mockResolveScanRow.mockResolvedValue(
      scan({ dangerScore: 4, scoreVersion: 2 }),
    );
    mockQuery.mockResolvedValue(distribution(137));

    const res = await call();
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(Object.keys(body).sort()).toEqual([
      "available",
      "betterThan",
      "sample",
    ]);
    expect(body).toMatchObject({ available: true, sample: 100 });
    expect(Number.isInteger(body.betterThan)).toBe(true);
  });

  it("answers available: false below 100 hosts", async () => {
    mockResolveScanRow.mockResolvedValue(scan({ dangerScore: 4 }));
    mockQuery.mockResolvedValue(distribution(99));
    expect(await (await call()).json()).toEqual({ available: false });
  });

  it("answers available: false for a partial scan", async () => {
    mockResolveScanRow.mockResolvedValue(
      scan({ dangerScore: 4, incomplete: ["tls"] }),
    );
    expect(await (await call()).json()).toEqual({ available: false });
    expect(mockQuery).not.toHaveBeenCalled();
  });
});
