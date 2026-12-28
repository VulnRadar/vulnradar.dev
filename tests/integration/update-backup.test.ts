import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pool from "@/lib/database/db";
import { requireUpdateBackup } from "@/lib/backup/update-backup";
import { createUser, describeIntegration } from "./_db";

/**
 * The first start of a new version, for real: the version is read from the
 * audit row a boot leaves, and the dump is scripts/backup-db.mjs run against
 * this database.
 */
let dir: string;

async function dumps(): Promise<string[]> {
  return (await readdir(dir)).filter((f) => !f.endsWith(".json"));
}

async function bootedOn(version: string): Promise<void> {
  await pool.query(
    `INSERT INTO admin_audit_log (action, actor_kind, metadata)
     VALUES ('boot.started', 'system', jsonb_build_object('appVersion', $1::text))`,
    [version],
  );
}

describeIntegration("the backup before an update", () => {
  beforeAll(async () => {
    dir = await mkdtemp(join(tmpdir(), "vulnradar-update-backup-"));
    vi.stubEnv("BACKUP_DIR", dir);
    await createUser();
  });

  afterAll(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true, force: true });
  });

  it("dumps on a version change only, and once", async () => {
    await bootedOn("9.0.0");
    await requireUpdateBackup(pool, { appName: "App", appVersion: "9.0.0" });
    expect(await dumps()).toHaveLength(0);

    await requireUpdateBackup(pool, { appName: "App", appVersion: "9.0.1" });
    expect(await dumps()).toHaveLength(1);

    await requireUpdateBackup(pool, { appName: "App", appVersion: "9.0.1" });
    expect(await dumps()).toHaveLength(1);
  }, 120_000);
});
