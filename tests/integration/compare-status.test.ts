import { beforeAll, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, unique, type TestUser } from "./_db";
import {
  COMPARE_HOST_ROW_LIMIT,
  COMPARE_SCAN_ROWS_SQL,
  PREVIOUS_COMPLETED_SCAN_SQL,
  groupCompareHosts,
  previousScanParams,
  type CompareScanRow,
} from "@/lib/history/compare-queries";

const caller = vi.hoisted(() => ({
  current: null as null | { userId: number },
}));

vi.mock("@/lib/auth", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/auth")>()),
  getSession: async () => caller.current,
}));
vi.mock("server-only", () => ({}));

const { GET } = await import("@/app/api/internal/compare/route");

/**
 * Which scans /compare will touch, judged by Postgres (bug-api-5, ux-flows-2,
 * bug-ui-user-10).
 *
 * A scan row is inserted as 'pending' with no findings before any work starts,
 * so diffing one reported every finding of the other scan as fixed. The unit
 * tier fakes the pool and can only show the status test is written down; these
 * show which rows Postgres actually answers with.
 */

interface Fixture {
  url: string;
  scannedAt: string;
  status?: string;
  incomplete?: boolean;
  scanType?: string | null;
  findings?: object[];
  crawlParentId?: number;
}

async function insertScan(
  userId: number,
  s: Fixture,
): Promise<{ id: number; publicId: string }> {
  const findings = s.findings ?? [];
  const { rows } = await pool.query<{ id: number; public_id: string }>(
    `INSERT INTO scan_history
       (user_id, url, status, started_at, scanned_at, scan_type, summary,
        findings, findings_count, duration, result_meta, crawl_parent_id)
     VALUES ($1, $2, $3, $4, $4, $5, '{}'::jsonb, $6::jsonb, $7, 1, $8::jsonb, $9)
     RETURNING id, public_id`,
    [
      userId,
      s.url,
      s.status ?? "completed",
      s.scannedAt,
      s.scanType === undefined ? "web" : s.scanType,
      JSON.stringify(findings),
      findings.length,
      JSON.stringify(s.incomplete ? { incomplete: ["tls"] } : {}),
      s.crawlParentId ?? null,
    ],
  );
  return { id: rows[0].id, publicId: rows[0].public_id };
}

function compare(a: string | null, b: string): Promise<Response> {
  const q = a ? `a=${a}&b=${b}` : `b=${b}`;
  return GET(new NextRequest(`http://localhost/api/v3/compare?${q}`));
}

describeIntegration("compare status", () => {
  let owner: TestUser;
  let other: TestUser;

  beforeAll(async () => {
    owner = await createUser();
    other = await createUser();
  });

  it("answers 409 for a failed scan and still diffs two completed ones", async () => {
    const url = `https://${unique("c409")}.test/`;
    const done = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-01T00:00:00Z",
      findings: [{ id: "csp--1", title: "No CSP", severity: "high" }],
    });
    const failed = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-02T00:00:00Z",
      status: "failed",
    });
    const later = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-03T00:00:00Z",
    });
    caller.current = { userId: owner.id };

    const refused = await compare(done.publicId, failed.publicId);
    expect(refused.status).toBe(409);

    const diffed = await compare(done.publicId, later.publicId);
    expect(diffed.status).toBe(200);
    const body = await diffed.json();
    expect(body.diff.summary.removed).toBe(1);
  });

  it("does not tell another account what state a scan is in", async () => {
    const url = `https://${unique("c404")}.test/`;
    const mine = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-01T00:00:00Z",
    });
    const theirs = await insertScan(other.id, {
      url,
      scannedAt: "2026-01-02T00:00:00Z",
      status: "pending",
    });
    caller.current = { userId: owner.id };

    expect((await compare(mine.publicId, theirs.publicId)).status).toBe(404);
  });

  it("resolves a lone b to the newest completed scan of the same URL before it", async () => {
    const url = `https://${unique("prev")}.test/`;
    const oldest = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-01T00:00:00Z",
    });
    const previous = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-02T00:00:00Z",
    });
    // Between previous and viewed, but never finished: skipped.
    await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-03T00:00:00Z",
      status: "failed",
    });
    // A different URL on the same host: not "the same exact URL".
    await insertScan(owner.id, {
      url: `${url}other`,
      scannedAt: "2026-01-03T12:00:00Z",
    });
    const viewed = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-04T00:00:00Z",
    });
    // Newer than the one being viewed: not "previous" either.
    await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-05T00:00:00Z",
    });
    caller.current = { userId: owner.id };

    const res = await compare(null, viewed.publicId);

    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.scanA.id).toBe(previous.id);
    expect(body.scanB.id).toBe(viewed.id);
    expect(body.scanA.id).not.toBe(oldest.id);
  });

  it("never picks a crawl's per-page row as the previous scan", async () => {
    const url = `https://${unique("crawlprev")}.test/`;
    const crawlOne = await insertScan(owner.id, {
      url,
      scannedAt: "2026-03-01T00:00:00Z",
    });
    // Same instant as the tracker and a higher id: what ORDER BY would pick.
    await insertScan(owner.id, {
      url,
      scannedAt: "2026-03-01T00:00:00Z",
      crawlParentId: crawlOne.id,
    });
    const crawlTwo = await insertScan(owner.id, {
      url,
      scannedAt: "2026-03-02T00:00:00Z",
    });
    await insertScan(owner.id, {
      url,
      scannedAt: "2026-03-02T00:00:00Z",
      crawlParentId: crawlTwo.id,
    });
    const single = await insertScan(owner.id, {
      url,
      scannedAt: "2026-03-03T00:00:00Z",
    });
    caller.current = { userId: owner.id };

    const afterCrawl = await (await compare(null, crawlTwo.publicId)).json();
    expect(afterCrawl.scanA.id).toBe(crawlOne.id);
    const afterSingle = await (await compare(null, single.publicId)).json();
    expect(afterSingle.scanA.id).toBe(crawlTwo.id);
  });

  it("never reads another account's scan as the previous one", async () => {
    const url = `https://${unique("xtenant")}.test/`;
    await insertScan(other.id, { url, scannedAt: "2026-01-01T00:00:00Z" });
    const viewed = await insertScan(owner.id, {
      url,
      scannedAt: "2026-01-02T00:00:00Z",
    });

    const { rows } = await pool.query(
      PREVIOUS_COMPLETED_SCAN_SQL,
      previousScanParams(owner.id, {
        url,
        scanned_at: "2026-01-02T00:00:00Z",
        id: viewed.id,
      }),
    );

    expect(rows).toEqual([]);
  });

  it("offers a host only when two of its scans can be diffed", async () => {
    const host = unique("hosts");
    const mixed = `https://${host}-mixed.test/`;
    const pair = `https://${host}-pair.test/`;
    const partial = `https://${host}-partial.test/`;
    const repo = `https://${host}-repo.test/`;
    await insertScan(owner.id, {
      url: mixed,
      scannedAt: "2026-02-01T00:00:00Z",
    });
    await insertScan(owner.id, {
      url: mixed,
      scannedAt: "2026-02-02T00:00:00Z",
      status: "failed",
    });
    await insertScan(owner.id, {
      url: pair,
      scannedAt: "2026-02-01T00:00:00Z",
    });
    await insertScan(owner.id, {
      url: pair,
      scannedAt: "2026-02-02T00:00:00Z",
    });
    await insertScan(owner.id, {
      url: pair,
      scannedAt: "2026-02-03T00:00:00Z",
      status: "pending",
    });
    await insertScan(owner.id, {
      url: partial,
      scannedAt: "2026-02-01T00:00:00Z",
    });
    await insertScan(owner.id, {
      url: partial,
      scannedAt: "2026-02-02T00:00:00Z",
      incomplete: true,
    });
    await insertScan(owner.id, {
      url: repo,
      scannedAt: "2026-02-01T00:00:00Z",
      scanType: "github",
    });
    await insertScan(owner.id, {
      url: repo,
      scannedAt: "2026-02-02T00:00:00Z",
      scanType: "github",
    });
    await insertScan(other.id, {
      url: mixed,
      scannedAt: "2026-02-03T00:00:00Z",
    });

    const { rows } = await pool.query<CompareScanRow>(COMPARE_SCAN_ROWS_SQL, [
      owner.id,
      COMPARE_HOST_ROW_LIMIT,
    ]);
    const hosts = groupCompareHosts(rows).map((g) => g.host);

    expect(hosts).toContain(`${host}-pair.test`);
    expect(hosts).not.toContain(`${host}-mixed.test`);
    expect(hosts).not.toContain(`${host}-partial.test`);
    expect(hosts).not.toContain(`${host}-repo.test`);
    // The unfinished scan is carried so the picker can show it as unavailable.
    const group = groupCompareHosts(rows).find(
      (g) => g.host === `${host}-pair.test`,
    );
    expect(group?.scans.map((s) => s.status)).toEqual([
      "pending",
      "completed",
      "completed",
    ]);
  });
});
