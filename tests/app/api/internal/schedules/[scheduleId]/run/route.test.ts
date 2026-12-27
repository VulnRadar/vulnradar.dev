import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
  query: vi.fn(),
  session: vi.fn(),
  startPass: vi.fn(),
}));
vi.mock("@/lib/database/db", () => ({ default: { query: h.query } }));
vi.mock("@/lib/auth", () => ({ getSession: h.session }));
vi.mock("@/lib/scanner/scheduled-scans-worker", () => ({
  startScheduledPass: h.startPass,
}));

const { POST } =
  await import("@/app/api/internal/schedules/[scheduleId]/run/route");

const run = (scheduleId = "5") =>
  POST(
    new NextRequest("http://localhost/api/internal/schedules/5/run", {
      method: "POST",
    }),
    { params: Promise.resolve({ scheduleId }) },
  );

beforeEach(() => {
  vi.clearAllMocks();
  h.session.mockResolvedValue({ userId: 7 });
});

describe("POST /api/internal/schedules/[scheduleId]/run", () => {
  it("makes the owner's schedule due and starts a pass", async () => {
    h.query.mockResolvedValue({ rows: [{ active: true }] });

    expect((await run()).status).toBe(202);
    const [sql, params] = h.query.mock.calls[0];
    expect(sql).toContain("user_id = $2");
    expect(params).toEqual([5, 7]);
    expect(h.startPass).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["one that is not theirs", { rows: [] }, 404],
    ["a paused one", { rows: [{ active: false }] }, 409],
  ])("does not run %s", async (_name, answer, status) => {
    h.query.mockResolvedValue(answer);

    expect((await run()).status).toBe(status);
    expect(h.startPass).not.toHaveBeenCalled();
  });

  it("refuses a caller who is not signed in", async () => {
    h.session.mockResolvedValue(null);

    expect((await run()).status).toBe(401);
    expect(h.query).not.toHaveBeenCalled();
  });
});
