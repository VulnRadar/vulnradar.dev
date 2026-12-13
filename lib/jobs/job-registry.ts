/**
 * The single-flight, in-memory job registry behind the admin backup and
 * self-update flows (lib/backup/job-store.ts, lib/updater/job-store.ts).
 *
 * Both jobs are a child process of this exact running Node process, so only
 * this process can observe them and a restart legitimately ends their
 * visibility; each store explains why that is right for its own job. What
 * they share is the bookkeeping: one active job at a time, a capped log, and
 * a capped history of finished jobs.
 *
 * The state lives on globalThis through globalSingleton. Next bundles a server
 * module once per runtime layer, and the backup store is written by both the
 * admin route and the scheduled worker started from instrumentation: two
 * copies of the map would each hold their own "active job", and the
 * single-flight guarantee below would hold per copy rather than per process.
 */

import { randomUUID } from "node:crypto";
import { globalSingleton } from "@/lib/runtime/global-singleton";

export interface RegistryJob {
  id: string;
  status: string;
  log: string[];
  error: string | null;
  startedAt: string;
  finishedAt: string | null;
}

/** What a store supplies when it creates a job; the registry fills the rest. */
export type NewJob<J extends RegistryJob> = Omit<
  J,
  "id" | "log" | "error" | "startedAt" | "finishedAt"
>;

export interface JobRegistry<J extends RegistryJob> {
  getActiveJobId(): string | null;
  /** Test-only: clears every job and the active-job pointer. */
  reset(): void;
  /**
   * Creates and reserves the active slot, or returns null if a job is already
   * active. The check-and-set is one synchronous step with no `await` in
   * between, which is what makes it safe against two concurrent requests that
   * each raced through their own async checks before reaching it.
   */
  create(fields: NewJob<J>): J | null;
  get(id: string): J | undefined;
  /** Most recently started job; a tie goes to the one inserted later. */
  latest(): J | undefined;
  appendLog(id: string, line: string): void;
  finish(id: string, status: J["status"], error?: string): void;
}

export function createJobRegistry<J extends RegistryJob>(
  key: string,
  options: {
    maxLogLines: number;
    maxCompletedJobs: number;
    finishedStatuses: readonly J["status"][];
  },
): JobRegistry<J> {
  const state = globalSingleton(key, () => ({
    jobs: new Map<string, J>(),
    activeJobId: null as string | null,
  }));

  function pruneCompletedJobs(): void {
    const completed = [...state.jobs.values()]
      .filter((j) => options.finishedStatuses.includes(j.status))
      .sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    while (completed.length > options.maxCompletedJobs) {
      const oldest = completed.shift();
      if (oldest) state.jobs.delete(oldest.id);
    }
  }

  return {
    getActiveJobId: () => state.activeJobId,

    reset() {
      state.jobs.clear();
      state.activeJobId = null;
    },

    create(fields) {
      if (state.activeJobId !== null) return null;
      const job = {
        ...fields,
        id: randomUUID(),
        log: [],
        error: null,
        startedAt: new Date().toISOString(),
        finishedAt: null,
      } as unknown as J;
      state.jobs.set(job.id, job);
      state.activeJobId = job.id;
      pruneCompletedJobs();
      return job;
    },

    get: (id) => state.jobs.get(id),

    latest() {
      let latest: J | undefined;
      for (const job of state.jobs.values()) {
        if (!latest || job.startedAt >= latest.startedAt) latest = job;
      }
      return latest;
    },

    appendLog(id, line) {
      const job = state.jobs.get(id);
      if (!job) return;
      for (const l of line.split(/\r?\n/)) {
        if (l.length > 0) job.log.push(l);
      }
      if (job.log.length > options.maxLogLines) {
        job.log.splice(0, job.log.length - options.maxLogLines);
      }
    },

    finish(id, status, error) {
      const job = state.jobs.get(id);
      if (!job) return;
      job.status = status;
      job.error = error ?? null;
      job.finishedAt = new Date().toISOString();
      if (state.activeJobId === id) state.activeJobId = null;
      pruneCompletedJobs();
    },
  };
}
