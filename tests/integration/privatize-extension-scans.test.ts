import { it, expect, beforeAll, afterAll } from "vitest";
import pool from "@/lib/database/db";
import { createUser as createAccount } from "@/lib/auth/auth";
import { runPrivatizeExtensionScans } from "../../scripts/maintenance/privatize-extension-scans.mjs";
import {
  describeIntegration,
  createUser,
  unique,
  setSettings,
  clearSettings,
} from "./_db";

/**
 * The extension-scan privacy fix, against the real boot schema.
 *
 * The cleanup script is one WHERE clause applied three ways (count, DELETE,
 * UPDATE) plus a join through host_reputation.source_scan_id. A fake pool
 * answers all of that whatever the columns are called, so the claim that a
 * dry run leaves every row alone and an applied run touches only public
 * API-key scans before the cutoff is checked here, on rows read back.
 */
describeIntegration("privatize-extension-scans", () => {
  let userId: number;
  let otherUserId: number;
  const ids: Record<string, number> = {};
  const host = `${unique("host")}.example.test`;
  const saved: number[][] = [];

  async function insertScan(
    owner: number,
    source: string,
    isPublic: boolean,
    scannedAt: string,
  ): Promise<number> {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scan_history (user_id, url, source, is_public, scanned_at)
       VALUES ($1, $2, $3, $4, ${scannedAt})
       RETURNING id`,
      [owner, `https://${host}/`, source, isPublic],
    );
    return rows[0].id;
  }

  async function isPublic(id: number): Promise<boolean> {
    const { rows } = await pool.query<{ is_public: boolean }>(
      "SELECT is_public FROM scan_history WHERE id = $1",
      [id],
    );
    return rows[0].is_public;
  }

  beforeAll(async () => {
    userId = (await createUser()).id;
    otherUserId = (await createUser()).id;
    const old = "NOW() - INTERVAL '2 days'";
    ids.apiPublic = await insertScan(userId, "api", true, old);
    ids.apiPrivate = await insertScan(userId, "api", false, old);
    ids.webPublic = await insertScan(userId, "web", true, old);
    ids.scheduledPublic = await insertScan(userId, "scheduled", true, old);
    ids.apiPublicAfterCutoff = await insertScan(userId, "api", true, "NOW()");
    ids.otherAccount = await insertScan(otherUserId, "api", true, old);
    await pool.query(
      `INSERT INTO host_reputation (host, danger_score, source_scan_id)
       VALUES ($1, 10, $2)`,
      [host, ids.apiPublic],
    );
  });

  afterAll(async () => {
    await pool.query("DELETE FROM host_reputation WHERE host = $1", [host]);
    await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [
      [userId, otherUserId],
    ]);
    await clearSettings();
  });

  const cutoff = () => new Date(Date.now() - 60 * 60 * 1000);

  it("dry run counts the target rows and changes none of them", async () => {
    const result = await runPrivatizeExtensionScans(pool, {
      before: cutoff(),
      userIds: [userId],
    });

    expect(result).toMatchObject({
      dryRun: true,
      scans: 1,
      accounts: 1,
      hostPages: 1,
    });
    expect(result.sample.map((r: { id: number }) => r.id)).toEqual([
      ids.apiPublic,
    ]);
    expect(await isPublic(ids.apiPublic)).toBe(true);
    const { rows } = await pool.query(
      "SELECT 1 FROM host_reputation WHERE host = $1",
      [host],
    );
    expect(rows).toHaveLength(1);
  });

  it("apply makes only public API-key scans before the cutoff private, and clears their host page", async () => {
    const result = await runPrivatizeExtensionScans(pool, {
      apply: true,
      before: cutoff(),
      userIds: [userId],
      saveIds: async (_path: string, record: { ids: number[] }) => {
        saved.push(record.ids);
        return "ids.json";
      },
    });

    expect(result).toMatchObject({ updated: 1, hostPagesCleared: 1 });
    expect(saved[0]).toEqual([ids.apiPublic]);
    expect(result.reversal).toContain(`ARRAY[${ids.apiPublic}]`);
    expect(await isPublic(ids.apiPublic)).toBe(false);
    expect(await isPublic(ids.webPublic)).toBe(true);
    expect(await isPublic(ids.scheduledPublic)).toBe(true);
    expect(await isPublic(ids.apiPublicAfterCutoff)).toBe(true);
    expect(await isPublic(ids.otherAccount)).toBe(true);
    const { rows } = await pool.query(
      "SELECT 1 FROM host_reputation WHERE host = $1",
      [host],
    );
    expect(rows).toHaveLength(0);
  });

  it("finds nothing left to do on a second run", async () => {
    const result = await runPrivatizeExtensionScans(pool, {
      apply: true,
      before: cutoff(),
      userIds: [userId],
      saveIds: async (_path: string, record: { ids: number[] }) => {
        saved.push(record.ids);
        return "ids.json";
      },
    });
    expect(result).toMatchObject({ scans: 0, updated: 0 });
  });
});

describeIntegration("new-account scan privacy default", () => {
  afterAll(async () => {
    await clearSettings();
  });

  async function createdDefault(): Promise<boolean> {
    const email = `${unique("signup")}@example.test`;
    const user = await createAccount(email, "correct horse battery staple");
    const { rows } = await pool.query<{ scans_private_by_default: boolean }>(
      "SELECT scans_private_by_default FROM users WHERE id = $1",
      [user.id],
    );
    await pool.query("DELETE FROM users WHERE id = $1", [user.id]);
    return rows[0].scans_private_by_default;
  }

  it("keeps the column default while NEW_ACCOUNT_SCANS_PRIVATE is off", async () => {
    await clearSettings();
    expect(await createdDefault()).toBe(false);
  });

  it("starts a new account private once NEW_ACCOUNT_SCANS_PRIVATE is on", async () => {
    await setSettings({ NEW_ACCOUNT_SCANS_PRIVATE: true });
    expect(await createdDefault()).toBe(true);
  });
});
