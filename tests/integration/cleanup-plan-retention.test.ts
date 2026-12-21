import { it, expect, beforeEach, afterEach } from "vitest";
import pool from "@/lib/database/db";
import { performDatabaseCleanup } from "@/lib/database/cleanup";
import {
  describeIntegration,
  createUser,
  setSettings,
  clearSettings,
} from "./_db";

/**
 * When the scan-history prune runs, and for whom, judged by Postgres.
 *
 * The prune is the one place the 4.0 plan change deletes anything, and the
 * promise that came with it is that nothing goes before
 * BILLING_PLAN_CHANGES_EFFECTIVE_DATE, never while billing is off, and never
 * for an account on a live gift (users.plan alone does not say which plan it is
 * on). The mocked unit tier proves the settings are read; only a real database
 * proves the user filter that carries the gift rule.
 */
const PAST = "2026-01-01";
const FUTURE = "2999-01-01";

describeIntegration("plan-scoped scan history retention", () => {
  let freeId: number;
  let proId: number;
  let giftedFreeId: number;

  async function seedScan(userId: number, daysOld: number) {
    await pool.query(
      `INSERT INTO scan_history (user_id, url, status, scanned_at)
       VALUES ($1, 'https://plan-retention.example.test/', 'completed',
               NOW() - ($2::int * INTERVAL '1 day'))`,
      [userId, daysOld],
    );
  }

  const scansOf = async (userId: number) =>
    (
      await pool.query<{ n: number }>(
        "SELECT COUNT(*)::int AS n FROM scan_history WHERE user_id = $1",
        [userId],
      )
    ).rows[0].n;

  beforeEach(async () => {
    freeId = (await createUser({ plan: "free" })).id;
    proId = (await createUser({ plan: "pro" })).id;
    giftedFreeId = (await createUser({ plan: "free" })).id;
    await pool.query(
      `INSERT INTO gifted_subscriptions (user_id, plan, expires_at)
       VALUES ($1, 'pro', NOW() + INTERVAL '30 days')`,
      [giftedFreeId],
    );
    // 60 days old: past Free's 30 day window, inside Pro's 730.
    for (const id of [freeId, proId, giftedFreeId]) await seedScan(id, 60);
    await setSettings({ BILLING_FREE_RETENTION: 30 });
  });

  afterEach(async () => {
    await pool.query(
      "DELETE FROM scan_history WHERE user_id = ANY($1::int[])",
      [[freeId, proId, giftedFreeId]],
    );
    await clearSettings();
  });

  it("deletes nothing before the plan-changes date, even past a plan's window", async () => {
    await setSettings({ BILLING_PLAN_CHANGES_EFFECTIVE_DATE: FUTURE });

    await performDatabaseCleanup();

    expect(await scansOf(freeId)).toBe(1);
    expect(await scansOf(proId)).toBe(1);
  });

  it("deletes nothing with billing off, even after the date", async () => {
    await setSettings({
      BILLING_PLAN_CHANGES_EFFECTIVE_DATE: PAST,
      BILLING_ENABLED: false,
    });

    await performDatabaseCleanup();

    expect(await scansOf(freeId)).toBe(1);
  });

  it("after the date prunes each plan on its own window and leaves a live gift alone", async () => {
    await setSettings({ BILLING_PLAN_CHANGES_EFFECTIVE_DATE: PAST });

    await performDatabaseCleanup();

    // Free: 60 days old is past its 30 day window.
    expect(await scansOf(freeId)).toBe(0);
    // Pro: inside its 730 days.
    expect(await scansOf(proId)).toBe(1);
    // A free account on a live Pro gift is left alone.
    expect(await scansOf(giftedFreeId)).toBe(1);
  });
});
