import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import pool from "@/lib/database/db";
import {
  BACKUP_TARGET_PROVIDERS,
  MAX_ENABLED_TARGETS,
} from "@/lib/backup/targets";
import {
  createTarget,
  openSecrets,
  updateTarget,
} from "@/lib/backup/targets/store";
import { describeIntegration, unique } from "./_db";

/**
 * The backup target store against a real PostgreSQL.
 *
 * What a faked pool cannot say: that the advisory lock really serialises two
 * transactions enabling targets at the same moment, so the cap of three holds
 * when both read "two enabled" before either has written; and that an edit
 * with no secret typed leaves secret_sealed exactly as it was in the row.
 */

const s3 = BACKUP_TARGET_PROVIDERS.s3;
const config = {
  preset: "aws",
  region: "eu-west-1",
  bucket: "vr-backups",
  accessKeyId: "AKIAEXAMPLE",
};
const secrets = { secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY" };
let previousBackupKey: string | undefined;

async function addDisabled(): Promise<number> {
  const r = await createTarget(
    s3,
    { name: unique("target").slice(0, 80), config, secrets },
    null,
  );
  if (!r.ok) throw new Error(r.error);
  return r.target.id;
}

describeIntegration("backup target store", () => {
  beforeAll(() => {
    previousBackupKey = process.env.BACKUP_ENCRYPTION_KEY;
    process.env.BACKUP_ENCRYPTION_KEY = "ab".repeat(32);
  });

  beforeEach(async () => {
    await pool.query("DELETE FROM backup_targets");
  });

  afterAll(async () => {
    await pool.query("DELETE FROM backup_targets");
    if (previousBackupKey === undefined)
      delete process.env.BACKUP_ENCRYPTION_KEY;
    else process.env.BACKUP_ENCRYPTION_KEY = previousBackupKey;
  });

  it("lets only one of two concurrent enables take the last slot", async () => {
    const ids: number[] = [];
    for (let i = 0; i < MAX_ENABLED_TARGETS + 1; i++)
      ids.push(await addDisabled());
    for (const id of ids.slice(0, MAX_ENABLED_TARGETS - 1)) {
      expect(await updateTarget(id, { enabled: true })).toMatchObject({
        ok: true,
      });
    }

    const [a, b] = await Promise.all([
      updateTarget(ids[MAX_ENABLED_TARGETS - 1], { enabled: true }),
      updateTarget(ids[MAX_ENABLED_TARGETS], { enabled: true }),
    ]);

    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].find((r) => !r.ok)).toMatchObject({ status: 409 });
    const { rows } = await pool.query<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM backup_targets WHERE enabled",
    );
    expect(rows[0].n).toBe(MAX_ENABLED_TARGETS);
  });

  it("lets only one of two concurrent creates take the last slot", async () => {
    for (let i = 0; i < MAX_ENABLED_TARGETS - 1; i++) {
      await updateTarget(await addDisabled(), { enabled: true });
    }
    const create = () =>
      createTarget(
        s3,
        { name: unique("t").slice(0, 80), config, secrets, enabled: true },
        null,
      );
    const results = await Promise.all([create(), create()]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    const { rows } = await pool.query<{ n: number }>(
      "SELECT COUNT(*)::int AS n FROM backup_targets WHERE enabled",
    );
    expect(rows[0].n).toBe(MAX_ENABLED_TARGETS);
  });

  it("keeps the sealed secret when an edit types none", async () => {
    const id = await addDisabled();
    const before = await pool.query(
      "SELECT secret_sealed, secret_last4 FROM backup_targets WHERE id = $1",
      [id],
    );

    const r = await updateTarget(id, {
      name: "Renamed",
      config: { ...config, prefix: "nightly" },
      secrets: {},
    });
    expect(r.ok).toBe(true);

    const after = await pool.query(
      "SELECT name, config, secret_sealed, secret_last4 FROM backup_targets WHERE id = $1",
      [id],
    );
    expect(after.rows[0].name).toBe("Renamed");
    expect(after.rows[0].config.prefix).toBe("nightly");
    expect(after.rows[0].secret_sealed).toBe(before.rows[0].secret_sealed);
    expect(after.rows[0].secret_last4).toBe("EKEY");
    expect(openSecrets(after.rows[0])).toEqual({ ok: true, secrets });
    expect(JSON.stringify(after.rows[0].config)).not.toContain(
      secrets.secretAccessKey,
    );
  });
});
