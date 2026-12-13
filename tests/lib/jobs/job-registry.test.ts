import { describe, it, expect, beforeEach, vi } from "vitest";
import { createJobRegistry, type RegistryJob } from "@/lib/jobs/job-registry";

interface TestJob extends RegistryJob {
  status: "running" | "done" | "failed";
  owner: number;
}

const KEY = "vulnradar.test.job-registry";

function registry(maxCompletedJobs = 2) {
  return createJobRegistry<TestJob>(KEY, {
    maxLogLines: 3,
    maxCompletedJobs,
    finishedStatuses: ["done", "failed"],
  });
}

beforeEach(() => {
  registry().reset();
});

describe("createJobRegistry", () => {
  it("fills in the bookkeeping fields and reserves the active slot", () => {
    const r = registry();
    const job = r.create({ status: "running", owner: 7 });
    expect(job).toMatchObject({
      status: "running",
      owner: 7,
      log: [],
      error: null,
      finishedAt: null,
    });
    expect(r.getActiveJobId()).toBe(job?.id);
    expect(r.create({ status: "running", owner: 8 })).toBeNull();
  });

  it("frees the slot on finish and records the outcome", () => {
    const r = registry();
    const job = r.create({ status: "running", owner: 1 })!;
    r.finish(job.id, "failed", "boom");
    expect(r.getActiveJobId()).toBeNull();
    expect(r.get(job.id)).toMatchObject({ status: "failed", error: "boom" });
    expect(r.get(job.id)?.finishedAt).not.toBeNull();
  });

  it("keeps only the newest lines of the log, skipping blank ones", () => {
    const r = registry();
    const job = r.create({ status: "running", owner: 1 })!;
    r.appendLog(job.id, "a\r\n\nb\nc");
    r.appendLog(job.id, "d");
    expect(r.get(job.id)?.log).toEqual(["b", "c", "d"]);
  });

  it("prunes the oldest finished jobs past the cap, never the active one", () => {
    vi.useFakeTimers();
    try {
      const r = registry(1);
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) {
        vi.setSystemTime(new Date(Date.UTC(2026, 0, 1, 0, i)));
        const job = r.create({ status: "running", owner: i })!;
        ids.push(job.id);
        if (i < 2) r.finish(job.id, "done");
      }
      expect(r.get(ids[0])).toBeUndefined();
      expect(r.get(ids[1])?.status).toBe("done");
      expect(r.get(ids[2])?.status).toBe("running");
      expect(r.latest()?.id).toBe(ids[2]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("is one registry per process, however many copies of the module load", async () => {
    // Next bundles a server module once per runtime layer. The admin route and
    // the worker started from instrumentation must see the same active job.
    const job = registry().create({ status: "running", owner: 1 })!;
    vi.resetModules();
    const copy = await import("@/lib/jobs/job-registry");
    const other = copy.createJobRegistry<TestJob>(KEY, {
      maxLogLines: 3,
      maxCompletedJobs: 2,
      finishedStatuses: ["done", "failed"],
    });
    expect(other.getActiveJobId()).toBe(job.id);
    expect(other.create({ status: "running", owner: 2 })).toBeNull();
  });
});
