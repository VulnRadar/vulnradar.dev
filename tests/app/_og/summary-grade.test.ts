/**
 * The social cards show the grade the report page shows. The page reads
 * result_meta.siteGrade (for a host, falling back to a grade worked out from
 * the snapshot's findings when the snapshot predates the stored one), so the
 * summaries the cards read do the same through the same functions, and a row
 * with neither returns null, which leaves the tile off the card.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { getSiteGrade } from "@/lib/scanner/site-grade";
import type { Vulnerability } from "@/lib/scanner/types";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/database/db", () => ({ default: { query } }));

const { getHostSummary } = await import("@/app/host/[hostname]/host-summary");
const { getShareSummary } = await import("@/app/shared/[token]/share-summary");

const FINDINGS = [
  { id: "sql-injection-error-based--a", severity: "high" },
  { id: "b", severity: "medium" },
] as unknown as Vulnerability[];

function hostRow(over: Record<string, unknown>) {
  return {
    danger_score: 4,
    severity_counts: { high: 1, medium: 1 },
    last_scanned_at: "2026-10-20T12:00:00Z",
    site_grade: null,
    findings: null,
    owner_verified: true,
    ...over,
  };
}

describe("host summary grade", () => {
  beforeEach(() => query.mockReset());

  it("returns the grade stored with the snapshot", async () => {
    query.mockResolvedValue({ rows: [hostRow({ site_grade: "B" })] });
    expect((await getHostSummary("example.com"))?.grade).toBe("B");
  });

  it("works one out from the findings for a snapshot that predates it", async () => {
    query.mockResolvedValue({ rows: [hostRow({ findings: FINDINGS })] });
    expect((await getHostSummary("example.com"))?.grade).toBe(
      getSiteGrade(FINDINGS),
    );
  });

  it("returns none when the row has neither, not an A+ for an empty list", async () => {
    query.mockResolvedValue({ rows: [hostRow({ findings: [] })] });
    expect((await getHostSummary("example.com"))?.grade).toBeNull();
    query.mockResolvedValue({ rows: [hostRow({})] });
    expect((await getHostSummary("example.com"))?.grade).toBeNull();
  });

  it("never prints a stored value that is not one of the six letters", async () => {
    query.mockResolvedValue({ rows: [hostRow({ site_grade: "<b>A</b>" })] });
    expect((await getHostSummary("example.com"))?.grade).toBeNull();
  });

  it("reads the grade out of result_meta and skips the wide findings column when it is stored", async () => {
    query.mockResolvedValue({ rows: [hostRow({ site_grade: "A" })] });
    await getHostSummary("example.com");
    const sql = String(query.mock.calls[0]![0]);
    expect(sql).toContain("result_meta->>'siteGrade'");
    // Only on a verified site: the other kind is counted from its findings.
    expect(sql).toMatch(/AND result_meta->>'siteGrade' IN[^]*THEN NULL/);
  });
});

describe("share summary grade", () => {
  const TOKEN = "a".repeat(64);
  const shareRow = (over: Record<string, unknown>) => ({
    url: "https://example.com/",
    summary: { high: 1, total: 1 },
    scanned_at: "2026-10-20T12:00:00Z",
    site_grade: null,
    ...over,
  });
  beforeEach(() => query.mockReset());

  it("returns the grade the shared page prints", async () => {
    query.mockResolvedValue({ rows: [shareRow({ site_grade: "F" })] });
    expect((await getShareSummary(TOKEN))?.grade).toBe("F");
  });

  it("returns none for a scan that carries no grade", async () => {
    query.mockResolvedValue({ rows: [shareRow({})] });
    expect((await getShareSummary(TOKEN))?.grade).toBeNull();
  });

  it("never prints a stored value that is not one of the six letters", async () => {
    query.mockResolvedValue({ rows: [shareRow({ site_grade: "toString" })] });
    expect((await getShareSummary(TOKEN))?.grade).toBeNull();
  });

  it("grades someone else's scan behind a global badge from its findings, not their verdicts", async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [
        shareRow({
          site_grade: "A+",
          findings: FINDINGS,
          user_id: 99,
          badge_owner_id: 42,
        }),
      ],
    });
    const summary = await getShareSummary(TOKEN);
    expect(summary?.grade).toBe(getSiteGrade(FINDINGS));
    expect(summary?.grade).not.toBe("A+");
  });

  it("asks for the grade on the badge fallback too", async () => {
    query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({
      rows: [shareRow({ site_grade: "A+", user_id: 1, badge_owner_id: 1 })],
    });
    expect((await getShareSummary(TOKEN))?.grade).toBe("A+");
    for (const call of query.mock.calls) {
      expect(String(call[0])).toContain("result_meta->>'siteGrade'");
    }
  });
});
