import { beforeEach, expect, it, vi } from "vitest";
import pool from "@/lib/database/db";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The dashboard widgets leave repo scans out, against the real schema.
 *
 * History and Assets filter scan_type = 'github' out of their lists (those
 * scans live at /repos), but the dashboard's five widgets read scan_history
 * directly and counted them, so the totals and the recent list contradicted
 * the page they link to. A faked pool answers the same whatever the WHERE
 * says; whether a repo scan is really excluded from the count, the unique
 * hosts, the recent rows, the severity breakdown and the activity strip is
 * Postgres's answer.
 */

const mockGetSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/auth")>();
  return { ...actual, getSession: () => mockGetSession() };
});

const { GET } = await import("@/app/api/internal/dashboard/route");

interface SeedScan {
  scanType: string;
  host: string;
  critical: number;
  title: string;
}

async function seed(userId: number, scan: SeedScan): Promise<void> {
  const summary = {
    critical: scan.critical,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
    total: scan.critical,
  };
  const findings = Array.from({ length: scan.critical }, () => ({
    title: scan.title,
    severity: "critical",
  }));
  await pool.query(
    `INSERT INTO scan_history
       (user_id, url, status, summary, findings, findings_count, source,
        scan_type, scanned_at)
     VALUES ($1, $2, 'completed', $3, $4, $5, 'web', $6, NOW())`,
    [
      userId,
      `https://${scan.host}/`,
      JSON.stringify(summary),
      JSON.stringify(findings),
      scan.critical,
      scan.scanType,
    ],
  );
}

describeIntegration("GET /api/v3/dashboard, against scan_history", () => {
  beforeEach(() => {
    mockGetSession.mockReset();
  });

  it("sends each recent scan's stored grade, and null for one without", async () => {
    const user = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id });
    const graded = `${unique("graded")}.example.test`;
    const older = `${unique("older")}.example.test`;
    await seed(user.id, {
      scanType: "web",
      host: older,
      critical: 0,
      title: "x",
    });
    await seed(user.id, {
      scanType: "web",
      host: graded,
      critical: 0,
      title: "x",
    });
    await pool.query(
      `UPDATE scan_history SET result_meta = '{"siteGrade":"B"}'::jsonb
        WHERE user_id = $1 AND url = $2`,
      [user.id, `https://${graded}/`],
    );

    const body = await (await GET()).json();
    const byUrl = Object.fromEntries(
      body.recentScans.map((s: { url: string; site_grade: string | null }) => [
        s.url,
        s.site_grade,
      ]),
    );
    expect(byUrl[`https://${graded}/`]).toBe("B");
    expect(byUrl[`https://${older}/`]).toBeNull();
  });

  it("counts a URL scan and ignores a repo scan in every widget", async () => {
    const user = await createUser();
    mockGetSession.mockResolvedValue({ userId: user.id });
    const site = `${unique("site")}.example.test`;
    await seed(user.id, {
      scanType: "web",
      host: site,
      critical: 1,
      title: "Missing CSP",
    });
    await seed(user.id, {
      scanType: "github",
      host: `github.com/${unique("org")}/repo`,
      critical: 3,
      title: "Hardcoded secret",
    });

    const res = await GET();
    expect(res.status).toBe(200);
    const body = await res.json();

    expect(body.totalScans).toBe(1);
    expect(body.uniqueSites).toBe(1);
    expect(body.recentScans).toHaveLength(1);
    expect(body.recentScans[0].url).toBe(`https://${site}/`);
    expect(body.severityBreakdown.critical).toBe(1);
    expect(body.topVulnerabilities).toEqual([
      { title: "Missing CSP", severity: "critical", count: 1 },
    ]);
    expect(
      body.dailyActivity.reduce(
        (sum: number, d: { scans: number }) => sum + d.scans,
        0,
      ),
    ).toBe(1);
    expect(body.sourceBreakdown).toEqual([{ source: "web", count: 1 }]);
  });
});
