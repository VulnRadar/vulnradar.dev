import { beforeEach, expect, it, vi } from "vitest";
import { createHash, randomBytes } from "node:crypto";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { BADGE_SCAN_JOIN_SQL } from "@/lib/shared/publishable-scan-sql";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * A crawl writes one row for itself, with every page's findings and the
 * host's, and one per page with that page's checks only. All of them carry
 * the same scanned_at, and the start page's row the same URL. Which one
 * Postgres picks for "the newest scan of this site" and lists first is what
 * these prove: it picked a page row, so the DNS finding was missing and the
 * grade was better than the site's (owner, 2026-12-21).
 */

const mockGetSession = vi.hoisted(() => vi.fn());
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: () => mockGetSession(),
}));

const history = await import("@/app/api/v4/history/route");
const assets = await import("@/app/api/internal/assets/route");
const dashboard = await import("@/app/api/internal/dashboard/route");

const SUMMARY = {
  critical: 0,
  high: 0,
  medium: 0,
  low: 1,
  info: 0,
  total: 1,
};

async function seedCrawl(userId: number, host: string) {
  const at = new Date().toISOString();
  const insert = async (path: string, parent: number | null) => {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scan_history
         (user_id, url, status, summary, findings, findings_count, source,
          scanned_at, is_public, crawl_parent_id, result_meta)
       VALUES ($1, $2, 'completed', $3, $4, 1, 'web', $5, true, $6, $7)
       RETURNING id`,
      [
        userId,
        `https://${host}${path}`,
        JSON.stringify(SUMMARY),
        JSON.stringify([{ id: `f-${path}`, title: "F", severity: "low" }]),
        at,
        parent,
        JSON.stringify(parent ? { crawlPage: {} } : { siteGrade: "B" }),
      ],
    );
    return rows[0].id;
  };
  const crawl = await insert("/", null);
  return {
    crawl,
    pages: [await insert("/", crawl), await insert("/a", crawl)],
  };
}

describeIntegration("a crawl's own row stands for the site", () => {
  let userId: number;
  let host: string;
  let crawl: number;

  beforeEach(async () => {
    userId = (await createUser()).id;
    mockGetSession.mockResolvedValue({ userId });
    host = `${unique("crawl")}.example.test`;
    ({ crawl } = await seedCrawl(userId, host));
  });

  it("lists first in History, with its pages after it and marked as pages", async () => {
    const res = await history.GET(
      new NextRequest("http://localhost/api/v4/history"),
    );
    expect(res.status).toBe(200);
    const { scans } = await res.json();
    expect(
      scans.map((r: { url: string; crawlPage: boolean }) => [
        r.url,
        r.crawlPage,
      ]),
    ).toEqual([
      [`https://${host}/`, false],
      [`https://${host}/a`, true],
      [`https://${host}/`, true],
    ]);
  });

  it("is the scan a badge publishes", async () => {
    const token = randomBytes(32).toString("hex");
    await pool.query(
      `INSERT INTO host_badges (user_id, url, badge_token, scope)
       VALUES ($1, $2, $3, 'user')`,
      [userId, `https://${host}/`, token],
    );
    const { rows } = await pool.query<{ id: number }>(
      `SELECT sh.id FROM ${BADGE_SCAN_JOIN_SQL}
       WHERE hb.badge_token_hash = $1`,
      [createHash("sha256").update(token).digest("hex")],
    );
    expect(rows.map((r) => r.id)).toEqual([crawl]);
  });

  it("is the host's latest result on Assets", async () => {
    await pool.query(
      "UPDATE scan_history SET findings_count = 7 WHERE id = $1",
      [crawl],
    );
    const res = await assets.GET(
      new NextRequest("http://localhost/api/internal/assets"),
    );
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.assets).toHaveLength(1);
    expect(body.assets[0]).toMatchObject({ host, findingsCount: 7 });
  });

  it("is the only one of them on the dashboard", async () => {
    const res = await dashboard.GET();
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.recentScans).toHaveLength(1);
  });
});
