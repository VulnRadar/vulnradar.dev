/**
 * The confidence model reaches API v4 without an adapter of its own: the v4
 * Scan keeps `findings` whole (lib/api/v4/adapters/scan-keys.ts), so what the
 * engine stored on a finding is what a v4 client reads. This proves it on
 * GET /api/v4/history/{id}; the report's half is in ./report/route.test.ts.
 */
import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { SCAN_ID, expectSchema, idParams, inSpace } from "../../_contract";

const mockQuery = vi.fn();
vi.mock("@/lib/database/db", () => ({
  default: { query: (...args: unknown[]) => mockQuery(...args) },
}));

vi.mock("@/lib/auth", () => ({
  getSession: async () => ({ userId: 7 }),
}));

vi.mock("@/lib/api/api-keys", () => ({
  UNLIMITED_API_KEY_DAILY_LIMIT: 999999,
  validateApiKey: vi.fn(),
  checkRateLimit: vi.fn(),
  recordUsage: vi.fn(),
}));

vi.mock("@/lib/teams/scan-teams", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/teams/scan-teams")>()),
  getScanResourceAccess: async () => ({ canRead: true, canWrite: true }),
  getScanTeamIds: async () => [],
}));

const { GET } = await import("@/app/api/v4/history/[id]/route");

const FINDING = {
  id: "hsts-missing--a1b2",
  title: "Missing HSTS header",
  severity: "medium",
  category: "headers",
  confidence: 92,
  confidenceFactors: [
    { source: "evidence", effect: 95, reason: "The header is absent." },
    {
      source: "history",
      effect: -3,
      reason:
        "People marked 3% of this check's findings as false positives across 31 sites.",
    },
  ],
  aiChecks: [
    {
      text: "Fetched the page again and read the headers.",
      evidence: { kind: "header", ref: "Strict-Transport-Security" },
    },
  ],
};

beforeEach(() => {
  mockQuery.mockReset();
  mockQuery.mockResolvedValueOnce({
    rows: [
      {
        id: 55,
        public_id: SCAN_ID,
        url: "https://example.com",
        summary: {
          critical: 0,
          high: 0,
          medium: 1,
          low: 0,
          info: 0,
          total: 1,
        },
        findings: [FINDING],
        findings_count: 1,
        duration: 100,
        scanned_at: new Date().toISOString(),
        user_id: 7,
        response_headers: null,
        notes: "",
      },
    ],
  });
  mockQuery.mockResolvedValueOnce({ rows: [] });
});

describe("GET /api/v4/history/{id}: finding confidence", () => {
  it("carries confidence, its factors and the AI's checks as the scan stored them", async () => {
    const res = await GET(
      await inSpace(new NextRequest("http://localhost/api/v4/history/x"), "v4"),
      idParams(SCAN_ID),
    );
    expect(res.status).toBe(200);
    const body = await expectSchema(res, "Scan");
    expect(body.findings).toEqual([FINDING]);
  });
});
