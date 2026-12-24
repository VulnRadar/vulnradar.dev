/**
 * The check research schedule: off at 0, never more often than every six
 * hours when on, a run only once the interval since the last one has passed,
 * and the Overview told about a tick only when it failed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const HOUR = 60 * 60 * 1000;

let lastStartedAt: Date | null = null;
const mockQuery = vi.fn(async (sql: string) => {
  if (sql.includes("max(started_at)")) return { rows: [{ at: lastStartedAt }] };
  return { rows: [{ sources: { osv: { status: "ok", count: 3 } } }] };
});
vi.mock("@/lib/database/db", () => ({
  default: { query: (sql: string) => mockQuery(sql) },
}));

let intervalHours = 0;
vi.mock("@/lib/config/runtime-config", () => ({
  getSettings: async (keys: string[]) =>
    Object.fromEntries(
      keys.map((k) => [
        k,
        k === "CHECK_RESEARCH_INTERVAL_HOURS" ? intervalHours : 1000,
      ]),
    ),
}));

const mockRunResearch = vi.fn();
vi.mock("@/lib/check-research/run", () => ({
  runResearch: (...args: unknown[]) => mockRunResearch(...args),
}));

const mockRecordAudit = vi.fn();
vi.mock("@/lib/audit/record", () => ({
  recordAuditEvent: (...args: unknown[]) => mockRecordAudit(...args),
}));

const escalator = vi.hoisted(() => ({
  recordSuccess: vi.fn(),
  recordFailure: vi.fn(),
}));
vi.mock("@/lib/admin/failure-escalation", () => ({
  createFailureEscalator: () => escalator,
}));

const {
  MIN_INTERVAL_HOURS,
  researchTick,
  scheduleHours,
  schedulePeriodicCheckResearch,
  stopPeriodicCheckResearch,
} = await import("@/lib/check-research/worker");

const NOW = new Date("2026-12-20T12:00:00Z");
const finished = {
  ok: true,
  runId: 4,
  status: "ok",
  advisoriesSeen: 3,
  draftsCreated: 1,
  proposalsCreated: 0,
  tokensUsed: 900,
  errors: [],
};

beforeEach(() => {
  vi.clearAllMocks();
  intervalHours = 0;
  lastStartedAt = null;
  mockRunResearch.mockResolvedValue(finished);
});

afterEach(() => {
  stopPeriodicCheckResearch();
  vi.useRealTimers();
});

describe("scheduleHours", () => {
  it("is off at 0 and never under the floor when on", () => {
    expect(scheduleHours(0)).toBeNull();
    expect(scheduleHours(1)).toBe(MIN_INTERVAL_HOURS);
    expect(scheduleHours(5)).toBe(6);
    expect(scheduleHours(24)).toBe(24);
  });
});

describe("researchTick", () => {
  it("does nothing while the schedule is off", async () => {
    expect(await researchTick(NOW)).toBe("off");
    expect(mockRunResearch).not.toHaveBeenCalled();
  });

  it("starts the first scheduled run when none has run yet", async () => {
    intervalHours = 24;
    expect(await researchTick(NOW)).toEqual(finished);
    expect(mockRunResearch).toHaveBeenCalledWith({
      trigger: "schedule",
      actorId: null,
      caps: { dailyTokenCap: 1000, maxAdvisories: 1000, maxDrafts: 1000 },
    });
    expect(mockRecordAudit.mock.calls[0][0]).toMatchObject({
      event: "check_research.run_finished",
      actor: "system",
      severity: "info",
      metadata: { runId: 4, trigger: "schedule", failedSources: [] },
    });
  });

  it("waits until the interval since the last run has passed", async () => {
    intervalHours = 24;
    lastStartedAt = new Date(NOW.getTime() - 23 * HOUR);
    expect(await researchTick(NOW)).toBe("not_due");
    lastStartedAt = new Date(NOW.getTime() - 24 * HOUR);
    expect(await researchTick(NOW)).toEqual(finished);
    expect(mockRunResearch).toHaveBeenCalledTimes(1);
  });

  it("holds a short setting to the six-hour floor", async () => {
    intervalHours = 1;
    lastStartedAt = new Date(NOW.getTime() - 5 * HOUR);
    expect(await researchTick(NOW)).toBe("not_due");
  });

  it("writes no audit row for a run that never got the lock", async () => {
    intervalHours = 24;
    mockRunResearch.mockResolvedValue({ ok: false, reason: "already running" });
    expect(await researchTick(NOW)).toEqual({
      ok: false,
      reason: "already running",
    });
    expect(mockRecordAudit).not.toHaveBeenCalled();
  });
});

describe("schedulePeriodicCheckResearch", () => {
  it("ticks hourly and counts a tick with the schedule off as healthy", async () => {
    vi.useFakeTimers();
    schedulePeriodicCheckResearch();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(escalator.recordSuccess).toHaveBeenCalledTimes(1);
    expect(escalator.recordFailure).not.toHaveBeenCalled();
    expect(mockRunResearch).not.toHaveBeenCalled();
  });

  it("reports a scheduled run that failed outright", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    intervalHours = 24;
    mockRunResearch.mockResolvedValue({
      ...finished,
      status: "failed",
      errors: ["no source answered"],
    });
    schedulePeriodicCheckResearch();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(escalator.recordFailure).toHaveBeenCalledTimes(1);
  });

  it("reports a tick that threw", async () => {
    vi.useFakeTimers();
    intervalHours = 24;
    mockQuery.mockRejectedValueOnce(new Error("pool closed"));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    schedulePeriodicCheckResearch();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(escalator.recordFailure).toHaveBeenCalledTimes(1);
    error.mockRestore();
  });

  it("stops ticking once stopped", async () => {
    vi.useFakeTimers();
    schedulePeriodicCheckResearch();
    stopPeriodicCheckResearch();
    await vi.advanceTimersByTimeAsync(3 * HOUR);
    expect(escalator.recordSuccess).not.toHaveBeenCalled();
  });
});
