import { describe, it, expect, vi } from "vitest";

vi.mock("@/lib/database/db", () => ({ default: { query: vi.fn() } }));
vi.mock("@/lib/notifications/notifications", () => ({
  sendNotificationEmail: vi.fn(),
}));

import { v3SunsetSendDetails } from "@/lib/admin/v3-sunset-notice";

describe("v3SunsetSendDetails", () => {
  it("leads with the stage and counts owners in the right number", () => {
    expect(v3SunsetSendDetails("t0", 1)).toBe("stage t0, 1 key owner");
    expect(v3SunsetSendDetails("t+4m", 0)).toBe("stage t+4m, 0 key owners");
    expect(v3SunsetSendDetails("t+4m", 5)).toBe("stage t+4m, 5 key owners");
  });
});
