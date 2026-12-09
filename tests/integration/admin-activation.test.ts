import { it, expect, afterAll, beforeAll } from "vitest";
import pool from "@/lib/database/db";
import { readActivationFunnel } from "@/lib/admin/activation-funnel";
import { describeIntegration, createUser } from "./_db";

/**
 * The Users tab's activation numbers against a real PostgreSQL.
 *
 * Every number is a COUNT over interval arithmetic, and a faked pool would
 * answer a window that is a second off exactly as it answers the right one.
 * The window is placed in 2003 so no other suite's rows (all created around
 * NOW()) land in it, and each boundary is seeded on both sides: one row on
 * the edge, one a second past it.
 */

const AT = new Date("2003-03-15T12:00:00Z");
const SECOND = 1000;
const DAY = 86_400 * SECOND;
const at = (offsetMs: number) => new Date(AT.getTime() + offsetMs);

const users: number[] = [];

async function account(createdAt: Date | null = null): Promise<number> {
  const { id } = await createUser();
  users.push(id);
  if (createdAt) {
    await pool.query("UPDATE users SET created_at = $2 WHERE id = $1", [
      id,
      createdAt,
    ]);
  }
  return id;
}

async function scan(
  userId: number,
  scannedAt: Date,
  { status = "completed", source = "web" } = {},
): Promise<void> {
  await pool.query(
    `INSERT INTO scan_history (user_id, url, status, source, scanned_at)
     VALUES ($1, 'https://activation.example.test/', $2, $3, $4)`,
    [userId, status, source, scannedAt],
  );
}

async function schedule(
  userId: number,
  createdAt: Date,
  active = true,
): Promise<void> {
  await pool.query(
    `INSERT INTO scheduled_scans (user_id, url, active, created_at)
     VALUES ($1, 'https://activation.example.test/', $2, $3)`,
    [userId, active, createdAt],
  );
}

async function webhook(userId: number, active: boolean): Promise<void> {
  await pool.query(
    `INSERT INTO webhooks (user_id, url, active)
     VALUES ($1, 'https://hook.example.test/', $2)`,
    [userId, active],
  );
}

async function sent(
  userId: number,
  kind: "watch_reminder" | "dormant_note" | "cert_expiry",
  sentAt: Date,
  subjectKey = sentAt.toISOString(),
): Promise<void> {
  await pool.query(
    `INSERT INTO lifecycle_emails (user_id, kind, subject_key, sent_at)
     VALUES ($1, $2, $3, $4)`,
    [userId, kind, subjectKey, sentAt],
  );
}

describeIntegration("admin activation numbers", () => {
  beforeAll(async () => {
    // A: everything, and its second scan exactly 7 days after its first.
    const a = await account(at(-29 * DAY));
    await scan(a, at(-28 * DAY));
    await scan(a, at(-21 * DAY));
    await schedule(a, at(-27 * DAY));
    await webhook(a, true);
    await pool.query("UPDATE users SET totp_enabled = true WHERE id = $1", [a]);

    // B: created exactly 30 days before: outside the cohort, whatever it did.
    const b = await account(at(-30 * DAY));
    await scan(b, at(-29 * DAY));
    await schedule(b, at(-29 * DAY));
    await webhook(b, true);

    // C: a second inside. Second scan a second short of a week; a scheduled
    // run later on is not a return. Paused schedule and webhook. Email 2FA.
    const c = await account(at(-30 * DAY + SECOND));
    await scan(c, at(-20 * DAY));
    await scan(c, at(-13 * DAY - SECOND));
    await scan(c, at(-5 * DAY), { source: "scheduled" });
    await schedule(c, at(-19 * DAY), false);
    await webhook(c, false);
    await pool.query(
      "UPDATE users SET two_factor_method = 'email' WHERE id = $1",
      [c],
    );

    // D: created at the instant itself (in), only a failed scan.
    const d = await account(AT);
    await scan(d, AT, { status: "failed" });

    // E: created a second after the instant: not yet an account.
    const e = await account(at(SECOND));
    await scan(e, at(2 * SECOND));

    // Lifecycle mail. These accounts are created now, outside the cohort.
    // F: watch reminder, schedule exactly 7 days later: counts.
    const f = await account();
    await sent(f, "watch_reminder", at(-10 * DAY));
    await schedule(f, at(-3 * DAY));

    // G: reminder sent exactly 30 days before: outside the window.
    const g = await account();
    await sent(g, "watch_reminder", at(-30 * DAY));
    await schedule(g, at(-29 * DAY));

    // H: reminder, a schedule from before it and one a second past 7 days.
    const h = await account();
    await sent(h, "watch_reminder", at(-12 * DAY));
    await schedule(h, at(-13 * DAY));
    await schedule(h, at(-5 * DAY + SECOND));

    // I: dormant note, a scan exactly 14 days later: counts.
    const i = await account();
    await sent(i, "dormant_note", at(-20 * DAY));
    await scan(i, at(-6 * DAY));

    // J: two notes (one account), then only a scheduled run and a failure.
    const j = await account();
    await sent(j, "dormant_note", at(-2 * DAY), "first");
    await sent(j, "dormant_note", at(-1 * DAY), "second");
    await scan(j, at(-1 * DAY + DAY / 2), { source: "scheduled" });
    await scan(j, AT, { status: "failed" });

    // K: note, a scan a second past 14 days.
    const k = await account();
    await sent(k, "dormant_note", at(-29 * DAY));
    await scan(k, at(-15 * DAY + SECOND));

    // L: a certificate warning is neither kind.
    const l = await account();
    await sent(l, "cert_expiry", at(-3 * DAY));
    await schedule(l, at(-2 * DAY));
  });

  afterAll(async () => {
    if (users.length > 0) {
      await pool.query("DELETE FROM users WHERE id = ANY($1)", [users]);
    }
  });

  it("counts the 30-day cohort and what it got as far as", async () => {
    const funnel = await readActivationFunnel(AT);
    expect(funnel).toMatchObject({
      new_accounts_30d: 3, // A, C, D
      with_completed_scan: 2, // A, C
      with_active_schedule: 1, // A
      with_active_webhook: 1, // A
      returned_after_7d: 1, // A
      with_two_factor: 2, // A (app), C (email)
    });
  });

  it("counts the lifecycle mail and who acted on it inside its window", async () => {
    const funnel = await readActivationFunnel(AT);
    expect(funnel).toMatchObject({
      watch_reminded: 2, // F, H
      watch_reminded_scheduled: 1, // F
      dormant_noted: 3, // I, J, K
      dormant_noted_returned: 1, // I
    });
  });

  it("answers every count as a number, so the panel can do arithmetic on it", async () => {
    const funnel = await readActivationFunnel(AT);
    expect(Object.keys(funnel)).toHaveLength(10);
    for (const [key, value] of Object.entries(funnel)) {
      expect(typeof value, key).toBe("number");
    }
  });
});
