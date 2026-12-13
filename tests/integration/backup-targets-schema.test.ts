import { it, expect, afterAll } from "vitest";
import pool from "@/lib/database/db";
import { describeIntegration, createUser, unique } from "./_db";

/**
 * backup_targets against a real PostgreSQL.
 *
 * What a faked pool cannot say: that the table's own CHECKs refuse a provider
 * nothing can upload to and a retention of zero, and that deleting the admin
 * who added a target keeps the target (ON DELETE SET NULL) rather than
 * blocking the erasure or taking the instance's backups with it.
 */

const targets: number[] = [];
const users: number[] = [];

async function insert(
  overrides: {
    provider?: string;
    keepLast?: number | null;
    days?: number | null;
    createdBy?: number | null;
  } = {},
): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO backup_targets (provider, name, retention_keep_last, retention_days, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      overrides.provider ?? "s3",
      unique("target").slice(0, 80),
      overrides.keepLast ?? null,
      overrides.days ?? null,
      overrides.createdBy ?? null,
    ],
  );
  targets.push(rows[0].id);
  return rows[0].id;
}

describeIntegration("backup_targets", () => {
  afterAll(async () => {
    if (targets.length > 0) {
      await pool.query("DELETE FROM backup_targets WHERE id = ANY($1)", [
        targets,
      ]);
    }
    if (users.length > 0) {
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [users]);
    }
  });

  it("starts a target disabled, with no private-network allowance and an empty config", async () => {
    const id = await insert({ provider: "webdav", keepLast: 7, days: 30 });
    const { rows } = await pool.query(
      "SELECT enabled, allow_private_network, config FROM backup_targets WHERE id = $1",
      [id],
    );
    expect(rows[0]).toEqual({
      enabled: false,
      allow_private_network: false,
      config: {},
    });
  });

  it("refuses an unknown provider", async () => {
    await expect(insert({ provider: "ftp" })).rejects.toThrow(
      /check constraint/i,
    );
  });

  it("refuses a retention of 0", async () => {
    await expect(insert({ keepLast: 0 })).rejects.toThrow(/check constraint/i);
    await expect(insert({ days: 0 })).rejects.toThrow(/check constraint/i);
  });

  it("keeps the target with created_by NULL when the admin who added it is deleted", async () => {
    const admin = await createUser({ role: "admin" });
    users.push(admin.id);
    const id = await insert({ createdBy: admin.id });

    await pool.query("DELETE FROM users WHERE id = $1", [admin.id]);

    const { rows } = await pool.query(
      "SELECT created_by FROM backup_targets WHERE id = $1",
      [id],
    );
    expect(rows).toEqual([{ created_by: null }]);
  });
});
