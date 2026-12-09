import { describe, it, expect, beforeEach, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

const mockGetGettingStarted = vi.fn();
vi.mock("@/lib/account/getting-started", () => ({
  getGettingStarted: (...args: unknown[]) => mockGetGettingStarted(...args),
}));

const { GET } =
  await import("@/app/api/internal/account/getting-started/route");

beforeEach(() => {
  mockGetSession.mockReset();
  mockGetGettingStarted.mockReset();
});

describe("GET /api/internal/account/getting-started", () => {
  it("answers 401 without a session and reads nothing", async () => {
    mockGetSession.mockResolvedValue(null);
    const res = await GET();
    expect(res.status).toBe(401);
    expect(mockGetGettingStarted).not.toHaveBeenCalled();
  });

  it("returns the session account's items", async () => {
    mockGetSession.mockResolvedValue({ userId: 9, email: "a@example.com" });
    mockGetGettingStarted.mockResolvedValue([{ id: "firstScan", done: true }]);
    const res = await GET();
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      items: [{ id: "firstScan", done: true }],
    });
    expect(mockGetGettingStarted).toHaveBeenCalledWith(9);
  });
});
