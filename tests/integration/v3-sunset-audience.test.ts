import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import {
  countV3SunsetAudiences,
  lastV3SunsetSends,
  selectV3SunsetAudience,
  v3SunsetSendDetails,
  withV3SunsetSendLock,
} from "@/lib/admin/v3-sunset-notice";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * Who the API v3 sunset notice reaches, against a real PostgreSQL: the
 * interval arithmetic, the CASE on the audience, the DISTINCT owner counts
 * and the revoked-key and disabled-account exclusions are all things a faked
 * pool would answer the same way whether they were right or not.
 */

interface KeyOpts {
  usedDaysAgo?: number | null;
  version?: "v3" | "v4" | null;
  revoked?: boolean;
  expiredDaysAgo?: number;
}

async function insertKey(userId: number, opts: KeyOpts = {}): Promise<string> {
  const prefix = unique("vr").slice(0, 40);
  await pool.query(
    `INSERT INTO api_keys (user_id, key_hash, key_prefix, name, last_used_at,
                           last_used_api_version, revoked_at, expires_at)
     VALUES ($1, $2, $3, 'k',
             CASE WHEN $4::int IS NULL THEN NULL
                  ELSE NOW() - make_interval(days => $4::int) END,
             $5::text, CASE WHEN $6::boolean THEN NOW() END,
             CASE WHEN $7::int IS NULL THEN NULL
                  ELSE NOW() - make_interval(days => $7::int) END)`,
    [
      userId,
      unique("hash"),
      prefix,
      opts.usedDaysAgo === undefined ? 1 : opts.usedDaysAgo,
      opts.version ?? null,
      opts.revoked ?? false,
      opts.expiredDaysAgo ?? null,
    ],
  );
  return prefix;
}

function ownersIn(rows: { userId: number }[], ids: number[]): number[] {
  return rows.map((r) => r.userId).filter((id) => ids.includes(id));
}

describeIntegration("API v3 sunset notice audience", () => {
  it("sends release day to owners of keys used in the last 90 days", async () => {
    const recent = await createUser();
    const stale = await createUser();
    const neverUsed = await createUser();
    const revoked = await createUser();
    const disabled = await createUser();
    const expired = await createUser();
    await insertKey(recent.id, { usedDaysAgo: 89, version: "v4" });
    await insertKey(stale.id, { usedDaysAgo: 91, version: "v3" });
    await insertKey(neverUsed.id, { usedDaysAgo: null });
    await insertKey(revoked.id, { usedDaysAgo: 1, revoked: true });
    await insertKey(disabled.id, { usedDaysAgo: 1 });
    await insertKey(expired.id, { usedDaysAgo: 100, expiredDaysAgo: 5 });
    await pool.query("UPDATE users SET disabled_at = NOW() WHERE id = $1", [
      disabled.id,
    ]);

    const ids = [
      recent.id,
      stale.id,
      neverUsed.id,
      revoked.id,
      disabled.id,
      expired.id,
    ];
    expect(ownersIn(await selectV3SunsetAudience("recent"), ids)).toEqual([
      recent.id,
    ]);
  });

  it("sends reminders to owners whose last call went to v3, used recently or not", async () => {
    const onV3 = await createUser();
    const onV4 = await createUser();
    await insertKey(onV3.id, { usedDaysAgo: 200, version: "v3" });
    await insertKey(onV4.id, { usedDaysAgo: 1, version: "v4" });

    expect(
      ownersIn(await selectV3SunsetAudience("v3"), [onV3.id, onV4.id]),
    ).toEqual([onV3.id]);
  });

  it("puts one owner's keys in one recipient, and counts owners not keys", async () => {
    const before = await countV3SunsetAudiences();
    const owner = await createUser();
    const a = await insertKey(owner.id, { usedDaysAgo: 2, version: "v3" });
    const b = await insertKey(owner.id, { usedDaysAgo: 1, version: "v3" });

    const recipient = (await selectV3SunsetAudience("v3")).find(
      (r) => r.userId === owner.id,
    );
    // Most recently used first.
    expect(recipient?.keys.map((k) => k.keyPrefix)).toEqual([b, a]);
    expect(recipient?.email).toBe(owner.email);

    const after = await countV3SunsetAudiences();
    expect(after.v3 - before.v3).toBe(1);
    expect(after.recent - before.recent).toBe(1);
  });

  it("reads the last send of each stage back from the audit rows", async () => {
    const admin = await createUser({ role: "admin" });
    await pool.query(
      `INSERT INTO admin_audit_log (admin_id, action, details, created_at)
       VALUES ($1, 'api_v3_sunset_notice_sent', $2, NOW() - INTERVAL '1 hour'),
              ($1, 'api_v3_sunset_notice_sent', $2, NOW() - INTERVAL '2 days')`,
      [admin.id, v3SunsetSendDetails("t+4m", 3)],
    );
    const sends = await lastV3SunsetSends();
    expect(sends["t+4m"]).toBeDefined();
    expect(Date.now() - Date.parse(sends["t+4m"]!)).toBeLessThan(
      2 * 60 * 60 * 1000,
    );
  });

  it("lets one admin at a time send a stage, and frees it afterwards", async () => {
    let inner: number | null | undefined;
    const outer = await withV3SunsetSendLock("t+2m", async () => {
      inner = await withV3SunsetSendLock("t+2m", async () => 1);
      // A different stage is a different lock.
      expect(await withV3SunsetSendLock("t0", async () => 2)).toBe(2);
      return 3;
    });
    expect(outer).toBe(3);
    expect(inner).toBeNull();
    expect(await withV3SunsetSendLock("t+2m", async () => 4)).toBe(4);
  });
});
