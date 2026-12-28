import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, readdir, rm, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Pool } from "pg";
import pool from "@/lib/database/db";
import {
  acquireBootSchemaLock,
  releaseBootSchemaLock,
} from "@/lib/database/boot/schema-lock";
import { newestBackupMtimeMs } from "@/lib/backup/newest-backup";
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

/** The script's exit code. */
function run(...args: string[]): Promise<number | null> {
  return new Promise((done) =>
    spawn(process.execPath, ["scripts/backup-db.mjs", ...args], {
      env: process.env,
      stdio: "ignore",
    }).once("close", done),
  );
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
    // ops-observability.test.ts counts these rows in the same database.
    await pool.query(
      "DELETE FROM admin_audit_log WHERE action = 'boot.started' AND metadata ->> 'appVersion' LIKE '9.0.%'",
    );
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

  it("never takes a dump killed halfway for a backup", async () => {
    const own = await mkdtemp(join(tmpdir(), "vulnradar-killed-backup-"));
    vi.stubEnv("BACKUP_DIR", own);
    const holder = await pool.connect();
    try {
      // The dump waits on this table with its file already open.
      await holder.query("BEGIN; LOCK TABLE users IN ACCESS EXCLUSIVE MODE");
      const child = spawn(process.execPath, ["scripts/backup-db.mjs"], {
        env: process.env,
        stdio: "ignore",
      });
      await vi.waitFor(
        async () => expect(await readdir(own)).not.toHaveLength(0),
        { timeout: 60_000, interval: 100 },
      );
      expect(await newestBackupMtimeMs()).toBeNull();
      const closed = new Promise((done) => child.once("close", done));
      child.kill("SIGKILL");
      await closed;
      expect(await newestBackupMtimeMs()).toBeNull();

      // The next run clears it away once nothing can still be writing to it.
      const [left] = await readdir(own);
      await utimes(join(own, left), 1, 1);
      await writeFile(join(own, "partial-vulnradar-backup-busy"), "");
      await holder.query("ROLLBACK");
      expect(await run()).toBe(0);
      const after = await readdir(own);
      expect(after).not.toContain(left);
      expect(after).toContain("partial-vulnradar-backup-busy");
      expect(await newestBackupMtimeMs()).not.toBeNull();
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
      vi.stubEnv("BACKUP_DIR", dir);
      await rm(own, { recursive: true, force: true });
    }
  }, 120_000);

  it("does not let a dead upload address stop an update", async () => {
    const server = createServer((_req, res) => {
      res.statusCode = 403;
      res.end();
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    vi.stubEnv(
      "BACKUP_OFFSITE_UPLOAD_URL",
      `http://127.0.0.1:${(server.address() as AddressInfo).port}/x`,
    );
    try {
      expect(await run()).toBe(1);
      expect(await run("--upload-may-fail")).toBe(0);
    } finally {
      vi.stubEnv("BACKUP_OFFSITE_UPLOAD_URL", "");
      await new Promise((done) => server.close(done));
    }
  }, 120_000);

  it("waits for another start longer than the pool lets a query run", async () => {
    const impatient = new Pool({
      connectionString: process.env.DATABASE_URL,
      statement_timeout: 300,
      query_timeout: 300,
    });
    const first = await acquireBootSchemaLock(pool, "App");
    let second: Awaited<ReturnType<typeof acquireBootSchemaLock>> | undefined;
    const waiting = acquireBootSchemaLock(impatient, "App").then((lock) => {
      second = lock;
    });
    try {
      await new Promise((done) => setTimeout(done, 2_500));
      expect(second).toBeUndefined();
      await releaseBootSchemaLock(first);
      await waiting;
      expect(second).toBeTruthy();
    } finally {
      await releaseBootSchemaLock(second ?? null);
      await impatient.end();
    }
  }, 30_000);
});
