import { afterEach, beforeEach, expect, it, vi } from "vitest";

import pool from "@/lib/database/db";
import {
  claimDueSchedules,
  processSchedule,
} from "@/lib/scanner/scheduled-scans-worker";
import { RUN_NOTES } from "@/lib/scanner/schedule-run-notes";
import {
  clearSettings,
  createTeam,
  createUser,
  describeIntegration,
  unique,
} from "./_db";

/**
 * The scheduled-scan worker's own statements against the real schema.
 *
 * Each property here is one a faked pool answers the same whether the SQL is
 * right or not: that the claim's EXISTS on users really leaves a disabled
 * owner's schedule unclaimed, that the owner lookup's team_members EXISTS is
 * false once the owner has left the team, that the outcome write's CASE
 * branches move the two streaks and stamp last_run_at, and that a capped
 * charge refused inside the reservation leaves the row closed as refused
 * rather than pending.
 *
 * Only what is not the database is replaced: the resolver-backed SSRF guard
 * (no DNS in CI), the scanner itself, and outbound mail.
 */
let targetCheck: { safe: boolean; code?: string; reason?: string } = {
  safe: true,
};
vi.mock("@/lib/scanner/safe-fetch", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/safe-fetch")>();
  return { ...actual, validateScanTarget: async () => targetCheck };
});

// Stands in for the scan by finishing the row the way the real executor does.
const executeScan = vi.fn(async ({ scanId }: { scanId: number }) => {
  await pool.query(
    `UPDATE scan_history SET status = 'completed' WHERE id = $1`,
    [scanId],
  );
});
vi.mock("@/lib/scanner/execute-scan", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/scanner/execute-scan")>();
  return {
    ...actual,
    executeScan: (params: { scanId: number }) => executeScan(params),
  };
});

const sendNotificationEmail = vi.fn(async (..._args: unknown[]) => true);
vi.mock("@/lib/notifications/notifications", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/notifications/notifications")>();
  return {
    ...actual,
    sendNotificationEmail: (...args: unknown[]) =>
      sendNotificationEmail(...args),
  };
});

// Answered here so the run reaches the capped charge with the counter already
// at the cap: the race the in-reservation charge exists to close. The charge
// itself is the real statement.
let gateLimit: number | null = null;
vi.mock("@/lib/rate-limiting/daily-limits", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/lib/rate-limiting/daily-limits")>();
  return {
    ...actual,
    canMakeRequest: async (userId: number) =>
      gateLimit === null
        ? actual.canMakeRequest(userId)
        : {
            allowed: true,
            limit: gateLimit,
            used: gateLimit - 1,
            remaining: 1,
            resetsAt: new Date(Date.now() + 3600_000).toISOString(),
          },
  };
});

/** A host under its own root domain, so no other run's target limit counts. */
function freshUrl(): string {
  return `https://${unique("sched").replace(/[^a-z0-9]/g, "")}.test/`;
}

describeIntegration("scheduled-scan worker", () => {
  beforeEach(async () => {
    // The claim is global, so "this row and nothing else" is only assertable
    // from an empty table. The tier runs one file at a time.
    await pool.query("DELETE FROM scheduled_scans");
  });

  afterEach(async () => {
    targetCheck = { safe: true };
    gateLimit = null;
    executeScan.mockClear();
    sendNotificationEmail.mockClear();
    await clearSettings();
  });

  async function verifiedUser(): Promise<number> {
    const user = await createUser();
    await pool.query(
      `UPDATE users SET email_verified_at = NOW() WHERE id = $1`,
      [user.id],
    );
    return user.id;
  }

  async function insertDueSchedule(
    userId: number,
    teamId: number | null = null,
  ): Promise<number> {
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO scheduled_scans (user_id, url, frequency, active, next_run_at, team_id)
       VALUES ($1, $2, 'daily', true, NOW() - INTERVAL '1 minute', $3)
       RETURNING id`,
      [userId, freshUrl(), teamId],
    );
    return rows[0].id;
  }

  async function claimOne(id: number) {
    const claimed = await claimDueSchedules(50, 15);
    const schedule = claimed.find((s) => s.id === id);
    expect(schedule).toBeDefined();
    return schedule!;
  }

  async function scheduleRow(id: number) {
    const { rows } = await pool.query<{
      active: boolean;
      last_outcome: string | null;
      last_outcome_reason: string | null;
      consecutive_failures: number;
      skipped_streak: number;
      last_run_at: Date | null;
      next_run_at: Date;
    }>(
      `SELECT active, last_outcome, last_outcome_reason, consecutive_failures,
              skipped_streak, last_run_at, next_run_at
         FROM scheduled_scans WHERE id = $1`,
      [id],
    );
    return rows[0];
  }

  async function runRows(userId: number) {
    const { rows } = await pool.query<{
      id: number;
      status: string;
      failure_kind: string | null;
      team_id: number | null;
      is_public: boolean;
    }>(
      `SELECT id, status, failure_kind, team_id, is_public
         FROM scan_history WHERE user_id = $1 AND source = 'scheduled'`,
      [userId],
    );
    return rows;
  }

  it("keeps a run whose AI review could not happen, and notes why on the schedule", async () => {
    const userId = await verifiedUser();
    await pool.query(
      `INSERT INTO user_ai_configs (user_id, ai_disabled) VALUES ($1, true)`,
      [userId],
    );
    const id = await insertDueSchedule(userId);
    await pool.query(
      `UPDATE scheduled_scans SET ai_review = true WHERE id = $1`,
      [id],
    );

    await processSchedule(await claimOne(id));

    await vi.waitFor(async () => {
      const { rows } = await pool.query(
        `SELECT last_outcome, last_outcome_reason, consecutive_failures
           FROM scheduled_scans WHERE id = $1`,
        [id],
      );
      expect(rows[0]).toEqual({
        last_outcome: "scanned",
        last_outcome_reason: RUN_NOTES.aiOff,
        consecutive_failures: 0,
      });
    });
    expect(sendNotificationEmail).toHaveBeenCalledTimes(1);
  });

  it("does not claim a disabled owner's schedule, and leaves its next_run_at alone", async () => {
    const enabled = await verifiedUser();
    const disabled = await verifiedUser();
    const enabledId = await insertDueSchedule(enabled);
    const disabledId = await insertDueSchedule(disabled);
    await pool.query(`UPDATE users SET disabled_at = NOW() WHERE id = $1`, [
      disabled,
    ]);

    const claimed = await claimDueSchedules(50, 15);

    expect(claimed.map((s) => s.id)).toEqual([enabledId]);
    expect((await scheduleRow(disabledId)).next_run_at.getTime()).toBeLessThan(
      Date.now(),
    );
  });

  it("does not scan for an owner disabled after the claim", async () => {
    const owner = await verifiedUser();
    const schedule = await claimOne(await insertDueSchedule(owner));
    await pool.query(`UPDATE users SET disabled_at = NOW() WHERE id = $1`, [
      owner,
    ]);

    const result = await processSchedule(schedule);

    expect(result.outcome).toBe("owner_disabled");
    expect(await runRows(owner)).toEqual([]);
    expect(executeScan).not.toHaveBeenCalled();
  });

  it("shares a run with the schedule's team while the owner is a member, and not after they leave", async () => {
    const owner = await verifiedUser();
    const teamId = await createTeam(owner);
    await pool.query(
      `INSERT INTO team_members (team_id, user_id, role) VALUES ($1, $2, 'owner')`,
      [teamId, owner],
    );

    await processSchedule(
      await claimOne(await insertDueSchedule(owner, teamId)),
    );
    await pool.query(
      `DELETE FROM team_members WHERE team_id = $1 AND user_id = $2`,
      [teamId, owner],
    );
    await processSchedule(
      await claimOne(await insertDueSchedule(owner, teamId)),
    );

    const teams = (await runRows(owner)).map((r) => r.team_id);
    expect(teams.sort()).toEqual([teamId, null].sort());
  });

  it("records a completed run, stamps last_run_at, clears both streaks and keeps the run private", async () => {
    const owner = await verifiedUser();
    const id = await insertDueSchedule(owner);
    await pool.query(
      `UPDATE scheduled_scans SET consecutive_failures = 3, skipped_streak = 2 WHERE id = $1`,
      [id],
    );

    const result = await processSchedule(await claimOne(id));

    expect(result.outcome).toBe("scanned");
    const row = await scheduleRow(id);
    expect(row.last_outcome).toBe("scanned");
    expect(row.last_outcome_reason).toBeNull();
    expect(row.consecutive_failures).toBe(0);
    expect(row.skipped_streak).toBe(0);
    expect(row.last_run_at).not.toBeNull();
    expect(row.next_run_at.getTime()).toBeGreaterThan(Date.now());
    expect((await runRows(owner))[0].is_public).toBe(false);
  });

  it("tries a name that does not resolve again before it counts as a failed run", async () => {
    const owner = await verifiedUser();
    const id = await insertDueSchedule(owner);
    targetCheck = {
      safe: false,
      code: "unreachable",
      reason: "DNS resolution failed: cannot verify target is safe to scan.",
    };

    const claimed = await claimOne(id);
    await processSchedule(claimed);
    const retry = await scheduleRow(id);
    expect(retry.consecutive_failures).toBe(0);
    expect(new Date(retry.next_run_at).getTime() - Date.now()).toBeLessThan(
      5 * 60_000,
    );
    expect(sendNotificationEmail).not.toHaveBeenCalled();
    for (let i = 0; i < 4; i++) await processSchedule(claimed);
    const result = await processSchedule(claimed);

    expect(result.outcome).toBe("unreachable");
    const row = await scheduleRow(id);
    expect(row.active).toBe(true);
    expect(row.last_outcome).toBe("failed");
    expect(row.consecutive_failures).toBe(1);
    expect(row.last_run_at).toBeNull();
    expect(sendNotificationEmail).toHaveBeenCalledTimes(1);
  });

  it("closes the row as refused and records a skip when the capped charge is refused", async () => {
    const owner = await verifiedUser();
    const id = await insertDueSchedule(owner);
    gateLimit = 2;
    await pool.query(
      `INSERT INTO rate_limits (key, "count", window_start)
       VALUES ($1, 2, date_trunc('day', NOW()))
       ON CONFLICT (key, window_start) DO UPDATE SET "count" = 2`,
      [`daily_scan:${owner}`],
    );

    const result = await processSchedule(await claimOne(id));

    expect(result.outcome).toBe("quota_gated");
    expect(executeScan).not.toHaveBeenCalled();
    const [run] = await runRows(owner);
    expect(run.status).toBe("failed");
    expect(run.failure_kind).toBe("quota_refused");
    const row = await scheduleRow(id);
    expect(row.last_outcome).toBe("quota_gated");
    expect(row.skipped_streak).toBe(1);
    expect(row.last_run_at).toBeNull();
  });
});
