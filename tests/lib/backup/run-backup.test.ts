import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { EventEmitter } from "node:events";

const mockSpawn = vi.fn();
vi.mock("node:child_process", () => ({
  spawn: (...args: unknown[]) => mockSpawn(...args),
}));
const audit = vi.hoisted(() => ({ emitAuditEvent: vi.fn() }));
vi.mock("@/lib/audit/record", () => audit);
const offsite = vi.hoisted(() => ({
  uploadNewestBackup: vi.fn(
    async (): Promise<{
      attempted: number;
      failed: number;
      skipped?: string;
    }> => ({
      attempted: 0,
      failed: 0,
    }),
  ),
}));
vi.mock("@/lib/backup/targets/upload-after-backup", () => offsite);

const { runBackupJob } = await import("@/lib/backup/run-backup");
const { createJob, getJob, __resetForTests } =
  await import("@/lib/backup/job-store");

interface FakeChild extends EventEmitter {
  stdout: EventEmitter;
  stderr: EventEmitter;
  kill: (signal?: string) => void;
}

function fakeChild(): FakeChild {
  const child = new EventEmitter() as FakeChild;
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = vi.fn();
  return child;
}

beforeEach(() => {
  __resetForTests();
  mockSpawn.mockReset();
  offsite.uploadNewestBackup.mockClear();
});

describe("runBackupJob", () => {
  it("spawns node against scripts/backup-db.mjs, cwd'd at the given app root", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);

    const promise = runBackupJob(job.id, "/app");
    child.emit("close", 0);
    await promise;

    expect(mockSpawn).toHaveBeenCalledTimes(1);
    const [command, args, options] = mockSpawn.mock.calls[0];
    expect(command).toBe(process.execPath);
    expect(args).toEqual([expect.stringContaining("backup-db.mjs")]);
    expect(options).toMatchObject({ cwd: "/app", shell: false });
  });

  it("lets the upload fail only for an update, which needs the local file", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);
    const promise = runBackupJob(job.id, "/app", "update");
    child.emit("close", 0);
    await promise;
    expect(mockSpawn.mock.calls[0][1]).toContain("--upload-may-fail");
  });

  it("marks the job successful and captures stdout when the script exits 0", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);

    const promise = runBackupJob(job.id, "/app");
    child.stdout.emit("data", Buffer.from("Backup complete.\n"));
    child.emit("close", 0);
    expect(await promise).toEqual({ ok: true });

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("success");
    expect(finished.error).toBeNull();
    expect(finished.log).toContain("Backup complete.");
  });

  it("marks the job failed with the exit code, capturing stderr, on a non-zero exit", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);

    const promise = runBackupJob(job.id, "/app");
    child.stderr.emit("data", Buffer.from("pg_dump: connection refused\n"));
    child.emit("close", 1);
    const result = await promise;

    // The resolved result is the only channel a caller has: the in-memory job
    // store is capped and wiped on restart, so a failure that is not reported
    // here is invisible to the scheduled worker's failure escalator.
    expect(result.ok).toBe(false);
    expect(result.error).toContain("exited with code 1");

    const finished = getJob(job.id)!;
    expect(finished.status).toBe("failed");
    expect(finished.error).toContain("exited with code 1");
    expect(finished.log).toContain("pg_dump: connection refused");
  });

  it("console.errors a non-zero exit so it reaches system_error_logs", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const promise = runBackupJob(job.id, "/app");
      child.emit("close", 2);
      await promise;
      expect(errorSpy).toHaveBeenCalledWith(
        expect.stringContaining("exited with code 2"),
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("marks the job failed when the process fails to spawn at all", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    try {
      const promise = runBackupJob(job.id, "/app");
      child.emit("error", new Error("ENOENT: node not found"));
      const result = await promise;

      expect(result).toEqual({ ok: false, error: "ENOENT: node not found" });
      expect(errorSpy).toHaveBeenCalled();
      const finished = getJob(job.id)!;
      expect(finished.status).toBe("failed");
      expect(finished.error).toBe("ENOENT: node not found");
    } finally {
      errorSpy.mockRestore();
    }
  });

  // spawn throws synchronously for a bad argument or an unreachable cwd,
  // before the child's own 'error' handler exists. That used to reject the
  // promise with finishJob never called, so the job-store's single-flight slot
  // stayed reserved for the life of the process: every later backup was
  // refused as "one is already running", and the scheduled worker reported
  // each of those refusals to the failure escalator as a healthy pass.
  it("releases the single-flight slot when spawn throws synchronously", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const job = createJob(1)!;
      mockSpawn.mockImplementation(() => {
        throw new Error("ENOENT: uv_cwd");
      });

      const result = await runBackupJob(job.id, "/app");

      expect(result).toEqual({ ok: false, error: "ENOENT: uv_cwd" });
      const finished = getJob(job.id)!;
      expect(finished.status).toBe("failed");
      expect(finished.error).toBe("ENOENT: uv_cwd");
      // The slot is free again, so the next backup is actually attempted
      // instead of being refused forever.
      expect(createJob(1)).not.toBeNull();
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("does not double-finish the job if both error and close fire", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);

    const promise = runBackupJob(job.id, "/app");
    child.emit("error", new Error("spawn failure"));
    child.emit("close", 1);
    await promise;

    const finished = getJob(job.id)!;
    expect(finished.error).toBe("spawn failure");
  });
});

/**
 * The off-site step: after a backup that worked, the newest file goes to every
 * enabled target, and a target that did not get it is reported to the caller
 * (the scheduled worker escalates it) without turning the local backup into a
 * failed one.
 */
describe("runBackupJob: the off-site copy", () => {
  it("copies after a successful run, into the job log, before the job finishes", async () => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);
    offsite.uploadNewestBackup.mockImplementationOnce(
      async (...args: unknown[]) => {
        expect(getJob(job.id)!.status).toBe("running");
        (args[0] as (line: string) => void)('Off-site copy: uploaded to "R2".');
        return { attempted: 1, failed: 0 };
      },
    );

    const promise = runBackupJob(job.id, "/app");
    child.emit("close", 0);
    expect(await promise).toEqual({ ok: true });
    expect(offsite.uploadNewestBackup).toHaveBeenCalledTimes(1);
    expect(getJob(job.id)!.status).toBe("success");
    expect(getJob(job.id)!.log.join("")).toContain('uploaded to "R2"');
  });

  it("reports a failed or skipped copy as offsiteFailed, keeping the run a success", async () => {
    for (const outcome of [
      { attempted: 2, failed: 1 },
      { attempted: 0, failed: 0, skipped: "Off-site copy skipped: x" },
    ]) {
      __resetForTests();
      const job = createJob(1)!;
      const child = fakeChild();
      mockSpawn.mockReturnValue(child);
      offsite.uploadNewestBackup.mockResolvedValueOnce(outcome);
      const promise = runBackupJob(job.id, "/app");
      child.emit("close", 0);
      expect(await promise).toEqual({ ok: true, offsiteFailed: true });
      expect(getJob(job.id)!.status).toBe("success");
    }
  });

  it("counts an off-site step that throws as failed, and logs it", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const job = createJob(1)!;
      const child = fakeChild();
      mockSpawn.mockReturnValue(child);
      offsite.uploadNewestBackup.mockRejectedValueOnce(new Error("db down"));
      const promise = runBackupJob(job.id, "/app");
      child.emit("close", 0);
      expect(await promise).toEqual({ ok: true, offsiteFailed: true });
      expect(errorSpy).toHaveBeenCalledWith(
        "[backup] Off-site copy failed:",
        "db down",
      );
    } finally {
      errorSpy.mockRestore();
    }
  });

  it("sends nothing when the backup itself failed", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const job = createJob(1)!;
      const child = fakeChild();
      mockSpawn.mockReturnValue(child);
      const promise = runBackupJob(job.id, "/app");
      child.emit("close", 1);
      await promise;
      expect(offsite.uploadNewestBackup).not.toHaveBeenCalled();
    } finally {
      errorSpy.mockRestore();
    }
  });
});

/**
 * The outcome as an audit row (F4): the job store holds it for twenty jobs and
 * forgets it on restart, and a scheduled run wrote no row at all. Each run
 * writes exactly one row, whichever way it settles.
 */
describe("runBackupJob: the audit log", () => {
  const emitted = async () => {
    await vi.dynamicImportSettled();
    return audit.emitAuditEvent.mock.calls.map(
      (call) => (call as unknown as [{ event: string; metadata: object }])[0],
    );
  };

  beforeEach(async () => {
    await vi.dynamicImportSettled();
    audit.emitAuditEvent.mockClear();
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("records a completed backup with how it was asked for and how long it took", async () => {
    const job = createJob(null)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);

    const promise = runBackupJob(job.id, "/app", "scheduled");
    child.emit("close", 0);
    await promise;

    expect(await emitted()).toEqual([
      expect.objectContaining({
        event: "backup.completed",
        targetRef: job.id,
        metadata: {
          jobId: job.id,
          trigger: "scheduled",
          durationMs: expect.any(Number),
        },
      }),
    ]);
  });

  it.each([
    [
      "a non-zero exit",
      (child: FakeChild) => child.emit("close", 1),
      "Backup script exited with code 1",
    ],
    [
      "a spawn error, even when close follows it",
      (child: FakeChild) => {
        child.emit("error", new Error("ENOENT: node not found"));
        child.emit("close", 1);
      },
      "ENOENT: node not found",
    ],
  ])("records %s as one backup.failed", async (_name, settle, error) => {
    const job = createJob(1)!;
    const child = fakeChild();
    mockSpawn.mockReturnValue(child);

    const promise = runBackupJob(job.id, "/app");
    settle(child);
    await promise;

    expect(await emitted()).toEqual([
      expect.objectContaining({
        event: "backup.failed",
        metadata: { jobId: job.id, trigger: "manual", error },
      }),
    ]);
  });

  it("records a spawn that throws before the child exists as one backup.failed", async () => {
    const job = createJob(1)!;
    mockSpawn.mockImplementation(() => {
      throw new Error("ENOENT: uv_cwd");
    });

    await runBackupJob(job.id, "/app");

    expect(await emitted()).toEqual([
      expect.objectContaining({
        event: "backup.failed",
        metadata: { jobId: job.id, trigger: "manual", error: "ENOENT: uv_cwd" },
      }),
    ]);
  });
});
