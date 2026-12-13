import { expect, it } from "vitest";
import pool from "@/lib/database/db";
import { createUser, describeIntegration } from "./_db";

/**
 * The webhook failure streak, against the real boot schema.
 *
 * What only Postgres can say: that the counter UPDATE adds one atomically
 * (two scans failing at once must not both read the same count), that its CASE
 * switches the webhook off at the threshold or on a 410 and marks the pause as
 * the system's, that a webhook the owner had already paused is not claimed, and
 * that the events array and the severity floor round-trip through the casts the
 * routes use. A faked pool answers every one of those the same way whether the
 * SQL is right or not.
 */
const { recordDeliveryFailure, recordDeliverySuccess } =
  await import("@/lib/webhooks/delivery");
const { FAILURE_PAUSE_THRESHOLD } = await import("@/lib/webhooks/events");

async function webhook(userId: number, active = true): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO webhooks (user_id, url, name, type, active)
     VALUES ($1, 'https://example.com/hook', 'hook', 'generic', $2)
     RETURNING id`,
    [userId, active],
  );
  return rows[0].id;
}

async function state(id: number) {
  const { rows } = await pool.query<{
    consecutive_failures: number;
    last_failure_at: Date | null;
    paused_by_system: boolean;
    active: boolean;
    events: string[];
    min_severity: string | null;
  }>(
    `SELECT consecutive_failures, last_failure_at, paused_by_system, active,
            events, min_severity
       FROM webhooks WHERE id = $1`,
    [id],
  );
  return rows[0];
}

describeIntegration("webhook failure streaks", () => {
  it("starts a new webhook with no failures and both events", async () => {
    const user = await createUser();
    const row = await state(await webhook(user.id));
    expect(row.consecutive_failures).toBe(0);
    expect(row.last_failure_at).toBeNull();
    expect(row.paused_by_system).toBe(false);
    expect(row.events).toEqual(["scan.completed", "scan.regressed"]);
    expect(row.min_severity).toBeNull();
  });

  it("counts failures one at a time and stamps when the last one was", async () => {
    const user = await createUser();
    const id = await webhook(user.id);

    expect(await recordDeliveryFailure(id, false)).toBe(1);
    expect(await recordDeliveryFailure(id, false)).toBe(2);

    const row = await state(id);
    expect(row.consecutive_failures).toBe(2);
    expect(row.last_failure_at).not.toBeNull();
    expect(row.active).toBe(true);
    expect(row.paused_by_system).toBe(false);
  });

  it("switches the webhook off, marked as the system's, at the threshold", async () => {
    const user = await createUser();
    const id = await webhook(user.id);

    for (let i = 1; i < FAILURE_PAUSE_THRESHOLD; i++) {
      await recordDeliveryFailure(id, false);
    }
    expect((await state(id)).active).toBe(true);

    await recordDeliveryFailure(id, false);
    const row = await state(id);
    expect(row.consecutive_failures).toBe(FAILURE_PAUSE_THRESHOLD);
    expect(row.active).toBe(false);
    expect(row.paused_by_system).toBe(true);
  });

  it("pauses on the first failure when the endpoint says 410", async () => {
    const user = await createUser();
    const id = await webhook(user.id);

    expect(await recordDeliveryFailure(id, true)).toBe(1);

    const row = await state(id);
    expect(row.active).toBe(false);
    expect(row.paused_by_system).toBe(true);
  });

  it("does not claim a pause the owner made while the delivery was in flight", async () => {
    const user = await createUser();
    const id = await webhook(user.id, false);

    await recordDeliveryFailure(id, true);

    const row = await state(id);
    expect(row.active).toBe(false);
    expect(row.paused_by_system).toBe(false);
    expect(row.consecutive_failures).toBe(1);
  });

  it("ends the streak on a success, and leaves a clean row alone", async () => {
    const user = await createUser();
    const id = await webhook(user.id);
    await recordDeliveryFailure(id, false);
    await recordDeliveryFailure(id, false);

    await recordDeliverySuccess(id);

    expect((await state(id)).consecutive_failures).toBe(0);
    await recordDeliverySuccess(id);
    expect((await state(id)).consecutive_failures).toBe(0);
    expect(await recordDeliveryFailure(id, false)).toBe(1);
  });

  it("counts failures that land at the same moment without losing one", async () => {
    const user = await createUser();
    const id = await webhook(user.id);

    const answers = await Promise.all(
      Array.from({ length: FAILURE_PAUSE_THRESHOLD }, () =>
        recordDeliveryFailure(id, false),
      ),
    );

    expect([...answers].sort()).toEqual(
      Array.from({ length: FAILURE_PAUSE_THRESHOLD }, (_, i) => i + 1),
    );
    const row = await state(id);
    expect(row.consecutive_failures).toBe(FAILURE_PAUSE_THRESHOLD);
    expect(row.active).toBe(false);
  });

  it("answers null for a webhook that was deleted under the delivery", async () => {
    const user = await createUser();
    const id = await webhook(user.id);
    await pool.query("DELETE FROM webhooks WHERE id = $1", [id]);

    expect(await recordDeliveryFailure(id, false)).toBeNull();
  });

  it("stores the events array and the floor through the casts the routes use", async () => {
    const user = await createUser();
    const { rows } = await pool.query<{ id: number }>(
      `INSERT INTO webhooks (user_id, url, name, type, events, min_severity)
       SELECT $1, 'https://example.com/hook', 'hook', 'generic', $2::text[], $3::varchar
       RETURNING id`,
      [user.id, ["scan.regressed"], "high"],
    );

    const row = await state(rows[0].id);
    expect(row.events).toEqual(["scan.regressed"]);
    expect(row.min_severity).toBe("high");

    await pool.query(
      "UPDATE webhooks SET events = $1::text[], min_severity = $2::varchar WHERE id = $3",
      [["scan.completed", "scan.regressed"], null, rows[0].id],
    );
    const after = await state(rows[0].id);
    expect(after.events).toEqual(["scan.completed", "scan.regressed"]);
    expect(after.min_severity).toBeNull();
  });
});
