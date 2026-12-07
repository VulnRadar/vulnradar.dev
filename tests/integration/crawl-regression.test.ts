import { it, expect, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { insertCrawlPageRows } from "@/lib/scanner/crawl-page-rows";
import type { CrawlPageRow } from "@/lib/scanner/crawl-page-rows";
import { checkForNewCriticalOrHighFindings } from "@/lib/scanner/regression-alert";
import { getPreviousCompletedScan } from "@/lib/scanner/previous-scan";
import { describeIntegration, createUser, unique } from "./_db";

// The trend route reads the caller's address for its rate limit, which only
// exists inside a request, and the signed-in scope reads the session cookie.
let sessionUserId: number | null = null;
vi.mock("@/lib/api/request-utils", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/api/request-utils")>()),
  getClientIp: async () => "203.0.113.77",
}));
vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () =>
    sessionUserId === null ? null : { userId: sessionUserId },
}));

const { GET: getTrend } =
  await import("@/app/api/internal/host/[hostname]/trend/route");

/**
 * What a crawl leaves behind, judged by Postgres (bug-scan-1, bug-api-7).
 *
 * A crawl writes a tracker row for the whole crawl and one child row per page.
 * The child row of the start page carries the crawl's own url and timestamp,
 * so every reader that asks for "the scans of this site" has to leave the
 * children out: the regression diff used to compare a crawl with its own start
 * page (every host-level high finding was new, every time, including every CI
 * --crawl run), and the host score trend plotted one point per page at a
 * single instant. A faked pool answers those queries the same whether the
 * exclusion is there or not.
 */

const HIGH = {
  id: "host-dns--abc",
  title: "SPF record missing",
  severity: "high",
  category: "dns",
  description: "d",
  evidence: "e",
  riskImpact: "r",
  explanation: "x",
  fixSteps: [],
  codeExamples: [],
};

function pageRow(url: string): CrawlPageRow {
  return {
    url,
    summary: { critical: 0, high: 1, medium: 0, low: 0, info: 0, total: 1 },
    findings: [HIGH],
    findingsCount: 1,
    duration: 100,
    responseHeaders: {},
    resultMeta: {},
  };
}

async function insertTracker(
  userId: number,
  url: string,
  isPublic: boolean,
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, url, source, notes, status, started_at, categories_total, is_public)
     VALUES ($1, $2, 'web', 'Full scan', 'running', NOW(), 0, $3)
     RETURNING id`,
    [userId, url, isPublic],
  );
  return rows[0].id;
}

/** One finished crawl: the pages first, then the tracker completing, as the executor does. */
async function runCrawl(opts: {
  userId: number;
  site: string;
  pages: number;
  scannedAt: string;
  isPublic?: boolean;
}): Promise<number> {
  const { userId, site, pages, scannedAt, isPublic = true } = opts;
  const url = `${site}/`;
  const trackerId = await insertTracker(userId, url, isPublic);
  const rows = [
    pageRow(url),
    ...Array.from({ length: pages - 1 }, (_unused, i) =>
      pageRow(`${site}/p${i}`),
    ),
  ];
  await insertCrawlPageRows(
    trackerId,
    {
      userId,
      scannedAt,
      source: "web",
      notes: "Full scan",
      isPublic,
      authenticated: false,
      teamId: null,
    },
    rows,
  );
  await pool.query(
    `UPDATE scan_history
     SET status = 'completed', findings = $2, findings_count = 1,
         summary = $3, scanned_at = $4
     WHERE id = $1`,
    [
      trackerId,
      JSON.stringify([HIGH]),
      JSON.stringify({ critical: 0, high: 1, medium: 0, low: 0, info: 0 }),
      scannedAt,
    ],
  );
  return trackerId;
}

async function insertSingleScan(
  userId: number,
  url: string,
  scannedAt: string,
  isPublic = true,
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, url, source, notes, status, scanned_at, findings, findings_count, is_public)
     VALUES ($1, $2, 'web', 'Full scan', 'completed', $3, $4, 1, $5)
     RETURNING id`,
    [userId, url, scannedAt, JSON.stringify([HIGH]), isPublic],
  );
  return rows[0].id;
}

function trendRequest(host: string, query = ""): NextRequest {
  return new NextRequest(`http://localhost/api/v3/host/${host}/trend${query}`, {
    method: "GET",
  });
}

async function trendOf(host: string, query = "") {
  const res = await getTrend(trendRequest(host, query), {
    params: Promise.resolve({ hostname: host }),
  });
  return {
    status: res.status,
    body: (await res.json()) as {
      points: { scanId: number; scannedAt: string }[];
    },
  };
}

describeIntegration("crawl regression diff", () => {
  it("marks every page row as the crawl's child and leaves the tracker unmarked", async () => {
    const user = await createUser();
    const host = `${unique("marks")}.example.test`;
    const trackerId = await runCrawl({
      userId: user.id,
      site: `https://${host}`,
      pages: 4,
      scannedAt: "2026-03-01T10:00:00Z",
    });

    const { rows } = await pool.query<{
      id: number;
      crawl_parent_id: number | null;
    }>(`SELECT id, crawl_parent_id FROM scan_history WHERE user_id = $1`, [
      user.id,
    ]);
    const tracker = rows.find((r) => r.id === trackerId)!;
    const children = rows.filter((r) => r.id !== trackerId);
    expect(tracker.crawl_parent_id).toBeNull();
    expect(children).toHaveLength(4);
    expect(children.every((r) => r.crawl_parent_id === trackerId)).toBe(true);
  });

  it("alerts on the first crawl of a site, which has no baseline", async () => {
    const user = await createUser();
    const site = `https://${unique("first")}.example.test`;
    const trackerId = await runCrawl({
      userId: user.id,
      site,
      pages: 3,
      scannedAt: "2026-03-01T10:00:00Z",
    });

    expect(
      await getPreviousCompletedScan(user.id, `${site}/`, trackerId),
    ).toBeNull();
    const result = await checkForNewCriticalOrHighFindings({
      userId: user.id,
      url: `${site}/`,
      scanId: trackerId,
      currentFindings: [HIGH as never],
    });
    expect(result.hasNewCriticalOrHigh).toBe(true);
  });

  it("diffs the second crawl against the first crawl's tracker, not against itself", async () => {
    const user = await createUser();
    const site = `https://${unique("second")}.example.test`;
    const first = await runCrawl({
      userId: user.id,
      site,
      pages: 5,
      scannedAt: "2026-03-01T10:00:00Z",
    });
    const second = await runCrawl({
      userId: user.id,
      site,
      pages: 5,
      scannedAt: "2026-03-02T10:00:00Z",
    });

    const previous = await getPreviousCompletedScan(
      user.id,
      `${site}/`,
      second,
    );
    expect(previous?.id).toBe(first);

    const result = await checkForNewCriticalOrHighFindings({
      userId: user.id,
      url: `${site}/`,
      scanId: second,
      currentFindings: [HIGH as never],
    });
    expect(result.hasNewCriticalOrHigh).toBe(false);
    expect(result.outstandingFindings.map((f) => f.id)).toEqual([HIGH.id]);
  });
});

describeIntegration("crawl host score trend", () => {
  it("shows a 40-page crawl as one point, beside the scan before it", async () => {
    const user = await createUser();
    const host = `${unique("trend")}.example.test`;
    const site = `https://${host}`;
    const earlier = await insertSingleScan(
      user.id,
      `${site}/`,
      "2026-03-01T10:00:00Z",
    );
    const crawl = await runCrawl({
      userId: user.id,
      site,
      pages: 40,
      scannedAt: "2026-03-02T10:00:00Z",
    });

    const { status, body } = await trendOf(host);

    expect(status).toBe(200);
    expect(body.points.map((p) => p.scanId)).toEqual([earlier, crawl]);
  });

  it("orders scans that share a timestamp by id", async () => {
    const user = await createUser();
    const host = `${unique("ties")}.example.test`;
    const ids = [] as number[];
    for (let i = 0; i < 3; i += 1) {
      ids.push(
        await insertSingleScan(
          user.id,
          `https://${host}/`,
          "2026-03-01T10:00:00Z",
        ),
      );
    }

    const { body } = await trendOf(host);

    expect(body.points.map((p) => p.scanId)).toEqual(ids);
  });

  it("charts the signed-in owner's private scans under scope=mine, and nobody else's", async () => {
    const owner = await createUser();
    const other = await createUser();
    const host = `${unique("mine")}.example.test`;
    const site = `https://${host}`;
    const mine = await insertSingleScan(
      owner.id,
      `${site}/`,
      "2026-03-01T10:00:00Z",
      false,
    );
    await insertSingleScan(other.id, `${site}/`, "2026-03-02T10:00:00Z", false);
    const crawl = await runCrawl({
      userId: owner.id,
      site,
      pages: 6,
      scannedAt: "2026-03-03T10:00:00Z",
      isPublic: false,
    });

    sessionUserId = null;
    expect((await trendOf(host, "?scope=mine")).status).toBe(401);
    // Nothing is public, so the public series is empty.
    expect((await trendOf(host)).body.points).toEqual([]);

    sessionUserId = owner.id;
    try {
      const { status, body } = await trendOf(host, "?scope=mine");
      expect(status).toBe(200);
      expect(body.points.map((p) => p.scanId)).toEqual([mine, crawl]);
    } finally {
      sessionUserId = null;
    }
  });
});
