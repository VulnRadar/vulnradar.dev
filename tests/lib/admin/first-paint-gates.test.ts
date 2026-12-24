/** The admin layout reads these before the page's own routes are asked, so each
 *  answers only for a role its route would answer, and reads nothing first. */
import { beforeEach, describe, expect, it, vi } from "vitest";

const gate = vi.hoisted(() => vi.fn());
const read = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth/authorization", () => ({ requirePermission: gate }));
vi.mock("@/lib/database/db", () => ({ default: { query: read } }));
vi.mock("@/lib/admin/revenue/read-model", () => ({
  getRevenueReadModel: read,
}));
vi.mock("@/lib/admin/ai-usage-report", () => ({ getAiUsageReport: read }));
vi.mock("@/lib/audit/query", () => ({ listAuditLog: read }));

import { loadRevenueShape } from "@/lib/admin/revenue/first-paint";
import { loadUserCount } from "@/lib/admin/user-count";
import { loadAuditShape } from "@/lib/audit/first-paint";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";

beforeEach(() => {
  gate.mockReset();
  read.mockReset();
});

describe("what the admin layout reads ahead", () => {
  it.each([
    ["revenue", loadRevenueShape, STAFF_PERMISSIONS.VIEW_BILLING_OVERVIEW],
    ["users", loadUserCount, STAFF_PERMISSIONS.VIEW_USERS],
    ["audit", loadAuditShape, STAFF_PERMISSIONS.VIEW_SYSTEM_EVENTS],
  ])("%s asks its route's permission first", async (_, load, permission) => {
    gate.mockResolvedValue(null);
    expect(await load()).toBeNull();
    expect(gate).toHaveBeenCalledWith(permission);
    expect(read).not.toHaveBeenCalled();
  });

  it("keeps a role without the full log to the system events", async () => {
    read.mockResolvedValue({ ok: true, body: { logs: [], totalPages: 1 } });
    gate.mockResolvedValue({ role: "ops" });
    await loadAuditShape();
    gate.mockResolvedValue({ role: "super_admin" });
    await loadAuditShape();
    expect(read.mock.calls.map((c) => c[1])).toEqual(["events", "all"]);
  });
});
