/** The saved scam check goes to whoever can read the scan and nobody else. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const m = vi.hoisted(() => ({
  session: vi.fn(),
  row: vi.fn(),
  access: vi.fn(),
}));
vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/auth", () => ({ getSession: m.session }));
vi.mock("@/lib/history/resolve-scan", () => ({ resolveScanRow: m.row }));
vi.mock("@/lib/teams/scan-teams", () => ({ getScanResourceAccess: m.access }));

const { GET } =
  await import("@/app/api/internal/history/[id]/scam-check/route");
const call = () =>
  GET(new NextRequest("http://localhost/api/internal/history/a/scam-check"), {
    params: Promise.resolve({ id: "a" }),
  });
const check = { verdict: "be-careful", reasons: [], notChecked: [] };

beforeEach(() => {
  m.session.mockReset().mockResolvedValue({ userId: 1 });
  m.row
    .mockReset()
    .mockResolvedValue({ id: 5, result_meta: { scamCheck: check } });
  m.access.mockReset().mockResolvedValue({ canRead: true });
});

describe("GET /api/internal/history/[id]/scam-check", () => {
  it("answers the saved check, or null for an older scan", async () => {
    expect(await (await call()).json()).toEqual({ check });
    m.row.mockResolvedValue({ id: 5, result_meta: null });
    expect(await (await call()).json()).toEqual({ check: null });
  });

  it("answers a guest 401 and a stranger the 404 of a missing scan", async () => {
    m.access.mockResolvedValue({ canRead: false });
    const stranger = await call();
    m.row.mockResolvedValue(null);
    const missing = await call();
    expect([stranger.status, missing.status]).toEqual([404, 404]);
    expect(await stranger.json()).toEqual(await missing.json());
    m.session.mockResolvedValue(null);
    expect((await call()).status).toBe(401);
  });
});
