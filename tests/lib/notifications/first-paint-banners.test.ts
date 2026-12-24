import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/database/db", () => ({ default: { query } }));
vi.mock("@/lib/auth", () => ({ getSession: async () => null }));
vi.mock("@/lib/auth/authorization", () => ({
  requireAdmin: async () => null,
  requireStaff: async () => null,
}));

import { loadFirstPaintBanners } from "@/lib/notifications/active-notifications";

beforeEach(() => {
  vi.useFakeTimers();
  query.mockReset();
});
afterEach(() => vi.useRealTimers());

describe("the banners every page waits for", () => {
  it("leaves out what floats over the page instead of pushing it", async () => {
    query.mockResolvedValue({
      rows: [
        { id: 1, type: "banner" },
        { id: 2, type: "toast" },
        { id: 3, type: "modal" },
      ],
    });
    expect(await loadFirstPaintBanners()).toEqual([{ id: 1, type: "banner" }]);
  });

  it("never holds the page for a database that does not answer", async () => {
    query.mockReturnValue(new Promise(() => {}));
    const banners = loadFirstPaintBanners();
    await vi.advanceTimersByTimeAsync(1000);
    expect(await banners).toEqual([]);
  });

  it("sends the page without banners when the database fails", async () => {
    query.mockRejectedValue(new Error("connection refused"));
    expect(await loadFirstPaintBanners()).toEqual([]);
  });
});
