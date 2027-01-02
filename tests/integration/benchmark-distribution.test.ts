import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { BENCHMARK_DISTRIBUTION_SQL } from "@/lib/scanner/benchmark";
import {
  DANGER_SCORE_SINCE,
  SCORE_VERSION,
} from "@/lib/scanner/score-findings";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * Which rows the result benchmark samples, against the real table.
 *
 * One host is one sample, and it is that host's latest complete scan across
 * every account: an older scan, a scan that did not finish everything, a
 * crawl's per-page row and a scan of a chosen subset of scanners all stay out.
 * DISTINCT ON, the JSONB tests and the host expression are Postgres's to
 * answer, so a faked pool proves none of it. The table is shared with every
 * other suite, so the assertions look only at this run's own hosts. Every row
 * is scored by the current curve unless a test says otherwise.
 */

async function addScan(
  userId: number,
  url: string,
  opts: {
    meta: Record<string, unknown>;
    daysAgo?: number;
    status?: string;
    crawlParentId?: number;
    authenticated?: boolean;
  },
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history
       (user_id, url, status, result_meta, scanned_at, crawl_parent_id, scan_type, authenticated)
     VALUES ($1, $2, $3, $4, NOW() - make_interval(days => $5::int), $6, 'web', $7)
     RETURNING id`,
    [
      userId,
      url,
      opts.status ?? "completed",
      JSON.stringify({ scoreVersion: SCORE_VERSION, ...opts.meta }),
      opts.daysAgo ?? 0,
      opts.crawlParentId ?? null,
      opts.authenticated ?? false,
    ],
  );
  return rows[0].id;
}

async function samplesFor(suffix: string) {
  const { rows } = await pool.query<{ host: string; score: number }>(
    `SELECT host, score FROM (${BENCHMARK_DISTRIBUTION_SQL}) d
      WHERE host LIKE '%' || $1 ORDER BY host`,
    [suffix],
  );
  return rows;
}

describeIntegration("benchmark distribution", () => {
  it("takes the latest complete scan of each host, once, across accounts", async () => {
    const suffix = `.${unique("bench")}.test`;
    const a = await createUser();
    const b = await createUser();

    await addScan(a.id, `https://one${suffix}/`, {
      meta: { dangerScore: 9 },
      daysAgo: 5,
    });
    await addScan(b.id, `http://ONE${suffix}`, {
      meta: { dangerScore: 2 },
      daysAgo: 1,
    });
    // Newer, but did not finish: the host keeps its latest complete scan.
    await addScan(a.id, `https://one${suffix}/`, {
      meta: { dangerScore: 0, incomplete: ["tls"] },
    });
    await addScan(a.id, `https://two${suffix}/path?q=1`, {
      meta: { dangerScore: 5 },
    });

    expect(await samplesFor(suffix)).toEqual([
      { host: `one${suffix}`, score: 2 },
      { host: `two${suffix}`, score: 5 },
    ]);
  });

  it("skips incomplete, partial, pending, old, old-curve and crawl-page rows", async () => {
    const suffix = `.${unique("bench-skip")}.test`;
    const u = await createUser();
    const tracker = await addScan(u.id, `https://crawl${suffix}/`, {
      meta: { dangerScore: 3, crawl: { pages: 2 } },
    });
    await addScan(u.id, `https://crawl${suffix}/about`, {
      meta: { dangerScore: 3 },
      crawlParentId: tracker,
    });
    await addScan(u.id, `https://partial${suffix}/`, {
      meta: { dangerScore: 1, incomplete: ["dns"] },
    });
    await addScan(u.id, `https://subset${suffix}/`, {
      meta: { dangerScore: 1, scanners: ["headers"] },
    });
    await addScan(u.id, `https://down${suffix}/`, {
      meta: { dangerScore: 0, pageUnreachable: { code: "dns" } },
    });
    // A signed-in scan grades the surface behind a login, not the public site.
    await addScan(u.id, `https://signedin${suffix}/`, {
      meta: { dangerScore: 1 },
      authenticated: true,
    });
    await addScan(u.id, `https://pending${suffix}/`, {
      meta: { dangerScore: 1 },
      status: "running",
    });
    await addScan(u.id, `https://old${suffix}/`, {
      meta: { dangerScore: 1 },
      daysAgo: 91,
    });
    await addScan(u.id, `https://unscored${suffix}/`, {
      meta: { checksRun: 10 },
    });
    // Scored by an older grade curve: not on the same scale.
    await addScan(u.id, `https://oldcurve${suffix}/`, {
      meta: { dangerScore: 1, scoreVersion: undefined },
    });
    await addScan(u.id, `https://othercurve${suffix}/`, {
      meta: { dangerScore: 1, scoreVersion: DANGER_SCORE_SINCE - 1 },
    });
    await addScan(u.id, `https://kept${suffix}/`, {
      meta: { dangerScore: 4, incomplete: [] },
    });

    expect(await samplesFor(suffix)).toEqual([
      { host: `kept${suffix}`, score: 4 },
    ]);
  });

  it("counts www and the bare name as one site, and leaves userinfo and a port out of the host", async () => {
    const suffix = `.${unique("bench-host")}.test`;
    const u = await createUser();
    await addScan(u.id, `https://www.same${suffix}/`, {
      meta: { dangerScore: 7 },
      daysAgo: 3,
    });
    await addScan(u.id, `https://same${suffix}:8443/`, {
      meta: { dangerScore: 6 },
      daysAgo: 1,
    });
    await addScan(u.id, `https://user:pw@cred${suffix}/`, {
      meta: { dangerScore: 2 },
    });

    expect(await samplesFor(suffix)).toEqual([
      { host: `cred${suffix}`, score: 2 },
      { host: `same${suffix}`, score: 6 },
    ]);
  });
});
