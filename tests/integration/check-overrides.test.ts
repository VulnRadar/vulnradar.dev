import { it, expect, beforeEach, afterAll } from "vitest";
import pool from "@/lib/database/db";
import {
  getActiveCheckOverrides,
  invalidateCheckOverridesCache,
} from "@/lib/scanner/check-overrides";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * check_overrides against a real PostgreSQL.
 *
 * What a faked pool cannot say: that the WHERE keeps an expired row out of
 * the scan-time read, that expires_at is required and the action is checked by
 * the table itself, that setting a check twice replaces the row, and that
 * deleting the admin who set an override leaves the override (ON DELETE SET
 * NULL) rather than blocking the erasure or taking the override with it.
 */

const created: string[] = [];

function checkId(): string {
  const id = unique("override-check");
  created.push(id);
  return id;
}

async function insert(
  id: string,
  action: string,
  expires: string,
  createdBy: number | null = null,
) {
  await pool.query(
    `INSERT INTO check_overrides (check_id, action, reason, expires_at, created_by)
     VALUES ($1, $2, 'integration test', ${expires}, $3)`,
    [id, action, createdBy],
  );
}

describeIntegration("check_overrides", () => {
  beforeEach(() => invalidateCheckOverridesCache());

  afterAll(async () => {
    if (created.length > 0) {
      await pool.query("DELETE FROM check_overrides WHERE check_id = ANY($1)", [
        created,
      ]);
    }
  });

  it("sets an override, reads it as active, and clears it", async () => {
    const id = checkId();
    await insert(id, "suppress", "now() + interval '30 days'");

    expect((await getActiveCheckOverrides()).get(id)).toBe("suppress");

    await pool.query("DELETE FROM check_overrides WHERE check_id = $1", [id]);
    invalidateCheckOverridesCache();
    expect((await getActiveCheckOverrides()).has(id)).toBe(false);
  });

  it("ignores an expired row at read time", async () => {
    const live = checkId();
    const expired = checkId();
    await insert(live, "info", "now() + interval '1 day'");
    await insert(expired, "suppress", "now() - interval '1 second'");

    const active = await getActiveCheckOverrides();

    expect(active.get(live)).toBe("info");
    expect(active.has(expired)).toBe(false);
  });

  it("replaces the override when the same check is set again", async () => {
    const id = checkId();
    await insert(id, "suppress", "now() + interval '30 days'");
    await pool.query(
      `INSERT INTO check_overrides (check_id, action, reason, expires_at)
       VALUES ($1, 'info', 'second', now() + interval '5 days')
       ON CONFLICT (check_id) DO UPDATE SET
         action = EXCLUDED.action, reason = EXCLUDED.reason,
         expires_at = EXCLUDED.expires_at`,
      [id],
    );

    const { rows } = await pool.query<{ action: string; reason: string }>(
      "SELECT action, reason FROM check_overrides WHERE check_id = $1",
      [id],
    );
    expect(rows).toEqual([{ action: "info", reason: "second" }]);
  });

  it("refuses an action other than suppress or info, and a row with no expiry", async () => {
    await expect(
      insert(checkId(), "delete", "now() + interval '1 day'"),
    ).rejects.toThrow();
    await expect(
      pool.query(
        `INSERT INTO check_overrides (check_id, action, reason, expires_at)
         VALUES ($1, 'info', 'no expiry', NULL)`,
        [checkId()],
      ),
    ).rejects.toThrow();
  });

  it("keeps the override, with created_by NULL, when the admin who set it is deleted", async () => {
    const admin = await createUser({ role: "admin" });
    const id = checkId();
    await insert(id, "suppress", "now() + interval '30 days'", admin.id);

    await pool.query("DELETE FROM users WHERE id = $1", [admin.id]);

    const { rows } = await pool.query<{
      action: string;
      created_by: number | null;
    }>("SELECT action, created_by FROM check_overrides WHERE check_id = $1", [
      id,
    ]);
    expect(rows).toEqual([{ action: "suppress", created_by: null }]);
  });
});
