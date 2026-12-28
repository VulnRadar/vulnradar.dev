import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import type { Pool } from "pg";

/**
 * Every update starts with a backup, whichever way it arrives. The migrator
 * takes one only when the schema version changes, so a new Docker image or a
 * git pull used to reach the boot schema with nothing to go back to.
 */

const mocks = vi.hoisted(() => ({
  runBackupJob: vi.fn(),
  newestBackupMtimeMs: vi.fn(),
  sendAdminAlert: vi.fn(async () => {}),
}));
vi.mock("@/lib/backup/run-backup", () => ({
  runBackupJob: mocks.runBackupJob,
}));
vi.mock("@/lib/backup/newest-backup", () => ({
  newestBackupMtimeMs: mocks.newestBackupMtimeMs,
}));
vi.mock("@/lib/admin/alert-webhook", () => ({
  sendAdminAlert: mocks.sendAdminAlert,
}));

import {
  __resetForTests,
  appendLog,
  createJob,
  finishJob,
} from "@/lib/backup/job-store";
import {
  backUpBeforeUpdate,
  requireUpdateBackup,
} from "@/lib/backup/update-backup";

const CONTEXT = { appName: "VulnRadar", appVersion: "4.2.8" };

function pool({
  usersTable = true,
  hasUsers = true,
  previous = "4.2.7" as string | null | undefined,
  auditFails = false,
} = {}): Pool {
  return {
    query: vi.fn(async (sql: string) => {
      if (sql.includes("to_regclass")) return { rows: [{ found: usersTable }] };
      if (sql.includes("FROM users")) return { rows: [{ found: hasUsers }] };
      if (auditFails) throw new Error("column metadata does not exist");
      return { rows: previous === undefined ? [] : [{ version: previous }] };
    }),
  } as unknown as Pool;
}

let exit: ReturnType<typeof vi.spyOn>;
let logged: string[];

beforeEach(() => {
  __resetForTests();
  vi.clearAllMocks();
  mocks.newestBackupMtimeMs.mockResolvedValue(null);
  mocks.runBackupJob.mockImplementation(async (id: string) => {
    finishJob(id, "success");
    return { ok: true };
  });
  logged = [];
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation((m) => {
    logged.push(String(m));
  });
  exit = vi.spyOn(process, "exit").mockImplementation(((code?: number) => {
    throw new Error(`process.exit(${code})`);
  }) as never);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("the first boot of a new version", () => {
  it.each([
    ["the last boot ran another version", pool()],
    ["no boot was ever recorded", pool({ previous: undefined })],
    ["the audit table is older than its columns", pool({ auditFails: true })],
  ])("backs up when %s", async (_why, db) => {
    await requireUpdateBackup(db, CONTEXT);
    expect(mocks.runBackupJob).toHaveBeenCalledWith(
      expect.any(String),
      process.cwd(),
      "update",
    );
    expect(exit).not.toHaveBeenCalled();
  });

  it.each([
    ["a restart of the same version", pool({ previous: "4.2.8" })],
    ["an empty database", pool({ usersTable: false })],
    ["a database nobody signed up to", pool({ hasUsers: false })],
  ])("does not back up for %s", async (_why, db) => {
    await requireUpdateBackup(db, CONTEXT);
    expect(mocks.runBackupJob).not.toHaveBeenCalled();
  });

  it("counts a backup from the last hour, and not one from before that", async () => {
    mocks.newestBackupMtimeMs.mockResolvedValue(Date.now() - 59 * 60_000);
    await requireUpdateBackup(pool(), CONTEXT);
    expect(mocks.runBackupJob).not.toHaveBeenCalled();

    mocks.newestBackupMtimeMs.mockResolvedValue(Date.now() - 61 * 60_000);
    await requireUpdateBackup(pool(), CONTEXT);
    expect(mocks.runBackupJob).toHaveBeenCalledTimes(1);
  });

  it("stops the boot and says why when the backup fails", async () => {
    mocks.runBackupJob.mockImplementation(async (id: string) => {
      appendLog(id, "Dumping...\nNo space left on device\n");
      finishJob(id, "failed", "Backup script exited with code 1");
      return { ok: false, error: "Backup script exited with code 1" };
    });

    await expect(requireUpdateBackup(pool(), CONTEXT)).rejects.toThrow(
      "process.exit(1)",
    );
    expect(logged.join("\n")).toContain("No space left on device");
    expect(logged.join("\n")).toContain("SKIP_UPDATE_BACKUP=true");
    expect(mocks.sendAdminAlert).toHaveBeenCalledTimes(1);
  });

  it("starts without one only when told to", async () => {
    vi.stubEnv("SKIP_UPDATE_BACKUP", "true");
    await requireUpdateBackup(pool(), CONTEXT);
    expect(mocks.runBackupJob).not.toHaveBeenCalled();
    expect(exit).not.toHaveBeenCalled();
  });
});

describe("backUpBeforeUpdate", () => {
  it("refuses while another backup is running, rather than counting it", async () => {
    createJob(7);
    const result = await backUpBeforeUpdate();
    expect(result.ok).toBe(false);
    expect(mocks.runBackupJob).not.toHaveBeenCalled();
  });
});
