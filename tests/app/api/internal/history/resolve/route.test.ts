import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/database/db", () => ({
  default: { query: vi.fn(async () => ({ rows: [] })) },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

const mockResolve = vi.fn();
vi.mock("@/lib/history/resolve-public-id", () => ({
  resolveScanForCaller: (...args: unknown[]) => mockResolve(...args),
}));

const { GET } = await import("@/app/api/internal/history/resolve/route");

const PUBLIC_ID = "0123456789abcdef0123456789abcdef";

function call(query: string) {
  return GET(
    new NextRequest(`http://localhost/api/internal/history/resolve${query}`),
  );
}

beforeEach(() => {
  mockGetSession.mockReset();
  mockResolve.mockReset();
});

describe("GET /api/internal/history/resolve", () => {
  it("answers the public id of a scan the caller owns, and says so", async () => {
    mockGetSession.mockResolvedValue({ userId: 7 });
    mockResolve.mockResolvedValue({ id: PUBLIC_ID, owned: true });
    const res = await call("?id=456");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ id: PUBLIC_ID, owned: true });
    expect(mockResolve).toHaveBeenCalledWith(7, "456");
  });

  it("answers a team reader's scan as not owned", async () => {
    mockGetSession.mockResolvedValue({ userId: 7 });
    mockResolve.mockResolvedValue({ id: PUBLIC_ID, owned: false });
    expect(await (await call("?id=456")).json()).toEqual({
      id: PUBLIC_ID,
      owned: false,
    });
  });

  it("answers one 404 for a missing scan and for somebody else's", async () => {
    mockGetSession.mockResolvedValue({ userId: 7 });
    mockResolve.mockResolvedValue(null);
    const missing = await call("?id=456");
    const theirs = await call("?id=457");
    expect(missing.status).toBe(404);
    expect(theirs.status).toBe(404);
    // The same body apart from the request id, which differs per request.
    const { requestId: _a, ...one } = await missing.json();
    const { requestId: _b, ...other } = await theirs.json();
    expect(one).toEqual(other);
  });

  it("passes an absent id through as empty, which the resolver refuses", async () => {
    mockGetSession.mockResolvedValue({ userId: 7 });
    mockResolve.mockResolvedValue(null);
    expect((await call("")).status).toBe(404);
    expect(mockResolve).toHaveBeenCalledWith(7, "");
  });

  it("needs a session, and never asks the resolver without one", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await call("?id=456")).status).toBe(401);
    expect(mockResolve).not.toHaveBeenCalled();
  });
});
