import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import {
  purgeRepoScans,
  purgeReplacedScheduledScans,
  purgeScan,
  purgeUserScans,
} from "@/lib/admin/purge-user-scans";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * Admin "Delete All Scans", against the real foreign-key graph.
 *
 * host_reputation.source_scan_id is ON DELETE SET NULL, so a bare DELETE on
 * scan_history does not remove the findings copy that /host/<hostname> serves:
 * it orphans it. The orphan is then unreachable, because every purge path
 * keys on source_scan_id. A mocked pool answers `DELETE FROM scan_history`
 * with "success" whatever the schema says, so only Postgres can say whether
 * anything survives.
 */
async function seedScan(userId: number): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO scan_history (user_id, url, status, started_at, scanned_at, scan_type)
     VALUES ($1, $2, 'completed', NOW(), NOW(), 'web')
     RETURNING id`,
    [userId, `https://${unique("purge")}.example.test/`],
  );
  return rows[0].id;
}

async function seedReport(scanId: number): Promise<string> {
  const host = `${unique("purge-host")}.example.test`;
  await pool.query(
    `INSERT INTO host_reputation (host, danger_score, source_scan_id)
     VALUES ($1, 40, $2)`,
    [host, scanId],
  );
  return host;
}

async function reportExists(host: string): Promise<boolean> {
  const { rows } = await pool.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM host_reputation WHERE host = $1",
    [host],
  );
  return rows[0].n === 1;
}

async function scanExists(id: number): Promise<boolean> {
  const { rows } = await pool.query<{ n: number }>(
    "SELECT COUNT(*)::int AS n FROM scan_history WHERE id = $1",
    [id],
  );
  return rows[0].n === 1;
}

describeIntegration("purging every scan a user owns", () => {
  it("leaves no host_reputation row behind, and touches nobody else's", async () => {
    const owner = await createUser();
    const bystander = await createUser();

    const ownerScans = [await seedScan(owner.id), await seedScan(owner.id)];
    const ownerReports = [
      await seedReport(ownerScans[0]),
      await seedReport(ownerScans[1]),
    ];
    // A scan that never produced a report, to prove the counts are separate.
    ownerScans.push(await seedScan(owner.id));

    const bystanderScan = await seedScan(bystander.id);
    const bystanderReport = await seedReport(bystanderScan);

    const result = await purgeUserScans(owner.id);

    expect(result).toEqual({ scans: 3, hostReports: 2 });
    for (const id of ownerScans) expect(await scanExists(id)).toBe(false);
    // The bug: these survived with source_scan_id NULL and kept serving.
    for (const host of ownerReports)
      expect(await reportExists(host)).toBe(false);

    expect(await scanExists(bystanderScan)).toBe(true);
    expect(await reportExists(bystanderReport)).toBe(true);

    await pool.query("DELETE FROM host_reputation WHERE host = $1", [
      bystanderReport,
    ]);
    await pool.query("DELETE FROM scan_history WHERE id = $1", [bystanderScan]);
  });

  it("is a no-op for a user with no scans", async () => {
    const user = await createUser();
    expect(await purgeUserScans(user.id)).toEqual({ scans: 0, hostReports: 0 });
  });

  it("does not take a report that another user's later scan now sources", async () => {
    // host_reputation is keyed by host, so a newer scan of the same host by a
    // different account takes over source_scan_id. Deleting the first
    // account's scans must not remove the report the second now owns.
    const first = await createUser();
    const second = await createUser();
    const firstScan = await seedScan(first.id);
    const host = await seedReport(firstScan);
    const secondScan = await seedScan(second.id);
    await pool.query(
      "UPDATE host_reputation SET source_scan_id = $2 WHERE host = $1",
      [host, secondScan],
    );

    const result = await purgeUserScans(first.id);

    expect(result).toEqual({ scans: 1, hostReports: 0 });
    expect(await reportExists(host)).toBe(true);

    await pool.query("DELETE FROM host_reputation WHERE host = $1", [host]);
    await pool.query("DELETE FROM scan_history WHERE id = $1", [secondScan]);
  });
});

describeIntegration("deleting one scan", () => {
  it("takes a whole-site scan's pages and their host reports, and no other scan", async () => {
    const owner = await createUser();
    const crawl = await seedScan(owner.id);
    const pages = [await seedScan(owner.id), await seedScan(owner.id)];
    const other = await seedScan(owner.id);
    await pool.query(
      "UPDATE scan_history SET crawl_parent_id = $1 WHERE id = ANY($2)",
      [crawl, pages],
    );
    const report = await seedReport(pages[0]);

    // One page alone leaves the crawl and the other page.
    expect(await purgeScan(pages[1], owner.id)).toEqual({
      scans: 1,
      hostReports: 0,
    });
    expect(await scanExists(crawl)).toBe(true);

    expect(await purgeScan(crawl, owner.id)).toEqual({
      scans: 2,
      hostReports: 1,
    });
    expect(await scanExists(pages[0])).toBe(false);
    expect(await reportExists(report)).toBe(false);
    expect(await scanExists(other)).toBe(true);

    await purgeUserScans(owner.id);
  });

  it("does nothing for an account that does not own the scan", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const scan = await seedScan(owner.id);
    expect((await purgeScan(scan, stranger.id)).scans).toBe(0);
    expect(await scanExists(scan)).toBe(true);
    await purgeUserScans(owner.id);
  });
});

describeIntegration("a schedule that keeps only its newest result", () => {
  /** A completed private scheduled scan of `url`, unless told otherwise. */
  async function seedRun(
    userId: number,
    url: string,
    columns: Record<string, unknown> = {},
  ): Promise<number> {
    const row = {
      user_id: userId,
      url,
      status: "completed",
      source: "scheduled",
      is_public: false,
      ...columns,
    };
    const names = Object.keys(row);
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scan_history (${names.join(", ")}, started_at, scanned_at)
       VALUES (${names.map((_, i) => `$${i + 1}`).join(", ")}, NOW(), NOW())
       RETURNING id`,
      Object.values(row),
    );
    return rows[0].id;
  }
  const site = () => `https://${unique("keep")}.example.test/`;

  it("deletes the earlier scheduled results of that site, crawl pages included", async () => {
    const owner = await createUser();
    const url = site();
    const old = await seedRun(owner.id, url);
    const page = await seedRun(owner.id, `${url}about`, {
      crawl_parent_id: old,
    });
    const failed = await seedRun(owner.id, url, { status: "failed" });
    const kept = await seedRun(owner.id, url);
    const keptPage = await seedRun(owner.id, `${url}about`, {
      crawl_parent_id: kept,
    });

    const { scans } = await purgeReplacedScheduledScans(owner.id, [url], kept);

    expect(scans).toBe(3);
    for (const id of [old, page, failed])
      expect(await scanExists(id)).toBe(false);
    for (const id of [kept, keptPage]) expect(await scanExists(id)).toBe(true);
  });

  it("keeps a scan somebody started, shared, or that belongs elsewhere", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const url = site();
    const link = () => unique("link");
    const crawl = await seedRun(owner.id, url);
    const stay = [
      await seedRun(owner.id, url, { source: "web" }),
      await seedRun(owner.id, url, { source: "api" }),
      await seedRun(owner.id, url, { share_token: link() }),
      await seedRun(owner.id, url, { status: "running" }),
      await seedRun(owner.id, site()),
      await seedRun(stranger.id, url),
      // One shared page keeps its whole crawl.
      crawl,
      await seedRun(owner.id, `${url}a`, {
        crawl_parent_id: crawl,
        share_token: link(),
      }),
    ];
    const kept = await seedRun(owner.id, url);
    const later = await seedRun(owner.id, url);

    const { scans } = await purgeReplacedScheduledScans(owner.id, [url], kept);

    expect(scans).toBe(0);
    for (const id of [...stay, kept, later])
      expect(await scanExists(id)).toBe(true);
  });

  it("never swaps a public result for a private one, which would empty the badge", async () => {
    const owner = await createUser();
    const url = site();
    const published = await seedRun(owner.id, url, { is_public: true });
    const quiet = await seedRun(owner.id, url);
    const hidden = await seedRun(owner.id, url);

    await purgeReplacedScheduledScans(owner.id, [url], hidden);
    expect(await scanExists(published)).toBe(true);
    expect(await scanExists(quiet)).toBe(false);

    const newest = await seedRun(owner.id, url, { is_public: true });
    await purgeReplacedScheduledScans(owner.id, [url], newest);
    expect(await scanExists(published)).toBe(false);
    expect(await scanExists(hidden)).toBe(false);
  });

  it("deletes nothing for a run that did not complete", async () => {
    const owner = await createUser();
    const url = site();
    const old = await seedRun(owner.id, url);
    const failed = await seedRun(owner.id, url, { status: "failed" });

    await purgeReplacedScheduledScans(owner.id, [url], failed);
    expect(await scanExists(old)).toBe(true);
  });
});

describeIntegration("deleting the scans of a repo taken off the list", () => {
  it("takes every scan of that repo and leaves the rest", async () => {
    const [owner, other] = [await createUser(), await createUser()];
    const add = async (userId: number, url: string, type = "github") => {
      const { rows } = await pool.query<{ id: number }>(
        `INSERT INTO scan_history (user_id, url, status, started_at, scanned_at, scan_type)
         VALUES ($1, $2, 'completed', NOW(), NOW(), $3) RETURNING id`,
        [userId, url, type],
      );
      return rows[0].id;
    };
    const gone = [await add(owner.id, "me/app"), await add(owner.id, "me/app")];
    const kept = [
      await add(owner.id, "me/site"),
      await add(owner.id, "me/app", "web"),
      await add(other.id, "me/app"),
    ];

    expect((await purgeRepoScans(owner.id, ["me/app", "x/y"])).scans).toBe(2);
    for (const id of gone) expect(await scanExists(id)).toBe(false);
    for (const id of kept) expect(await scanExists(id)).toBe(true);
  });
});
