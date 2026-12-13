/**
 * PATCH /api/internal/history/[id]/target-type: who may change a scan's type,
 * and when.
 *
 * Access runs through the real getScanResourceAccess over a faked pool, the
 * helper the history detail's PATCH uses, so these cases fail if the route
 * drifts from that rule. applyTargetType is the engine's and has its own suite.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";

const OWNER = 7;
const SCAN = {
  id: 55,
  public_id: "0123456789abcdef0123456789abcdef",
  user_id: OWNER,
  team_id: null as number | null,
  status: "completed",
};

const GRADED = {
  summary: { critical: 0, high: 1, medium: 0, low: 2, info: 0, total: 3 },
  findings_count: 3,
  site_grade: "B",
};

let scanRow: typeof SCAN | null;
let teamIds: number[];
let memberRole: string | null;
vi.mock("@/lib/database/db", () => ({
  default: {
    query: async (sql: string) => {
      if (sql.includes("FROM scan_history_teams"))
        return { rows: teamIds.map((team_id) => ({ team_id })) };
      if (sql.includes("AS site_grade")) return { rows: [GRADED] };
      if (sql.includes("FROM scan_history"))
        return { rows: scanRow ? [scanRow] : [] };
      if (sql.includes("FROM team_members"))
        return { rows: memberRole ? [{ role: memberRole }] : [] };
      if (sql.includes("FROM users")) return { rows: [{ role: "user" }] };
      throw new Error(`unexpected query: ${sql}`);
    },
  },
}));

const mockGetSession = vi.fn();
vi.mock("@/lib/auth", () => ({ getSession: () => mockGetSession() }));

const mockApplyTargetType = vi.fn();
vi.mock("@/lib/scanner/recompute-scan-score", () => ({
  applyTargetType: (...args: unknown[]) => mockApplyTargetType(...args),
}));

const { PATCH } =
  await import("@/app/api/internal/history/[id]/target-type/route");

function patch(body: unknown, id = SCAN.public_id) {
  return PATCH(
    new NextRequest(`http://localhost/api/internal/history/${id}/target-type`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );
}

beforeEach(() => {
  scanRow = { ...SCAN };
  teamIds = [];
  memberRole = null;
  mockGetSession.mockReset();
  mockGetSession.mockResolvedValue({ userId: OWNER });
  mockApplyTargetType.mockReset();
  mockApplyTargetType.mockResolvedValue({
    notRun: ["client-side", "vibe-code"],
  });
});

describe("PATCH /api/internal/history/[id]/target-type", () => {
  it("lets the owner change the type and answers with the new grade, counts and skipped categories", async () => {
    const res = await patch({ targetType: "rest-api" });

    expect(res.status).toBe(200);
    expect(mockApplyTargetType).toHaveBeenCalledWith(
      SCAN.id,
      "rest-api",
      OWNER,
    );
    expect(await res.json()).toEqual({
      targetType: "rest-api",
      siteGrade: "B",
      summary: { critical: 0, high: 1, medium: 0, low: 2, info: 0, total: 3 },
      findingsCount: 3,
      skippedCategories: ["client-side", "vibe-code"],
    });
  });

  it("answers 401 without a session", async () => {
    mockGetSession.mockResolvedValue(null);
    expect((await patch({ targetType: "website" })).status).toBe(401);
    expect(mockApplyTargetType).not.toHaveBeenCalled();
  });

  it.each([["auto"], ["unknown"], ["api"], [null], [3]])(
    "refuses %j with a 400 that lists the types",
    async (targetType) => {
      const res = await patch({ targetType });

      expect(res.status).toBe(400);
      expect((await res.json()).error).toContain("openapi-api");
      expect(mockApplyTargetType).not.toHaveBeenCalled();
    },
  );

  it("answers 404 for a scan that does not exist", async () => {
    scanRow = null;
    expect((await patch({ targetType: "website" })).status).toBe(404);
  });

  it("answers another account's scan with the same 404, never a 403", async () => {
    scanRow = { ...SCAN, user_id: 99 };

    const res = await patch({ targetType: "website" });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Scan not found" });
    expect(mockApplyTargetType).not.toHaveBeenCalled();
  });

  it("refuses a team viewer, who can read the scan but not edit it", async () => {
    scanRow = { ...SCAN, user_id: 99, team_id: 4 };
    teamIds = [4];
    memberRole = "viewer";

    const res = await patch({ targetType: "website" });

    expect(res.status).toBe(403);
    expect(mockApplyTargetType).not.toHaveBeenCalled();
  });

  it("lets a team member whose role may edit scans change it", async () => {
    scanRow = { ...SCAN, user_id: 99, team_id: 4 };
    teamIds = [4];
    memberRole = "member";

    expect((await patch({ targetType: "spa" })).status).toBe(200);
    // Graded as the owner's scan, with the owner's false-positive marks.
    expect(mockApplyTargetType).toHaveBeenCalledWith(SCAN.id, "spa", 99);
  });

  it.each(["pending", "running"])(
    "answers 409 while the scan is %s",
    async (status) => {
      scanRow = { ...SCAN, status };

      const res = await patch({ targetType: "website" });

      expect(res.status).toBe(409);
      expect(mockApplyTargetType).not.toHaveBeenCalled();
    },
  );

  it("answers 409 for a scan that failed, which has no result to regrade", async () => {
    scanRow = { ...SCAN, status: "failed" };
    expect((await patch({ targetType: "website" })).status).toBe(409);
    expect(mockApplyTargetType).not.toHaveBeenCalled();
  });

  it("answers 404 when the scan stopped being a finished one before the write", async () => {
    mockApplyTargetType.mockResolvedValue(null);
    expect((await patch({ targetType: "website" })).status).toBe(404);
  });
});
