import { afterAll, expect, it } from "vitest";
import pool from "@/lib/database/db";
import { PLAN_ID_MIGRATION_STATEMENTS } from "@/lib/database/schema/plan-id-migration.mjs";
import { migratePlanIds } from "@/lib/database/boot/backfills";
import { createUser, describeIntegration, unique } from "./_db";

/**
 * The 4.0 plan-id migration against the real boot schema.
 *
 * What a faked pool cannot say: that the plan CHECKs the boot path replaced
 * accept the 4.0 ids and refuse the old ones, that every column holding a
 * plan id moves (core and pro supporter to pro, elite to team), that two old
 * ids sharing one snapshot bucket are summed rather than one overwriting the
 * other, and that a second run changes nothing.
 *
 * The old rows can only be written with the CHECK out of the way, so the
 * whole thing runs in one transaction that is rolled back: the dropped
 * constraint and every row come back as they were.
 */

const OLD = ["core_supporter", "pro_supporter", "elite_supporter"] as const;
const hash = () => unique("h").padEnd(64, "0").slice(0, 64);

async function run(client: { query: typeof pool.query }): Promise<number> {
  let changed = 0;
  for (const sql of PLAN_ID_MIGRATION_STATEMENTS) {
    changed += (await client.query(sql)).rowCount ?? 0;
  }
  return changed;
}

describeIntegration("plan id migration (4.0)", () => {
  const created: number[] = [];
  afterAll(async () => {
    await pool.query("DELETE FROM users WHERE id = ANY($1)", [created]);
  });

  it("the boot schema's plan CHECKs take the 4.0 ids and refuse the old ones", async () => {
    const user = await createUser({ plan: "business" });
    created.push(user.id);
    await expect(
      pool.query("UPDATE users SET plan = 'elite_supporter' WHERE id = $1", [
        user.id,
      ]),
    ).rejects.toThrow(/users_plan_check/);
    await expect(
      pool.query(
        `INSERT INTO gifted_subscriptions (user_id, plan, expires_at)
         VALUES ($1, 'core_supporter', NOW() + INTERVAL '1 day')`,
        [user.id],
      ),
    ).rejects.toThrow(/gifted_subscriptions_plan_check/);
  });

  it("moves every stored plan id, merges shared snapshot buckets, and is idempotent", async () => {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        "ALTER TABLE users DROP CONSTRAINT IF EXISTS users_plan_check",
      );
      await client.query(
        "ALTER TABLE gifted_subscriptions DROP CONSTRAINT IF EXISTS gifted_subscriptions_plan_check",
      );

      const ids: number[] = [];
      for (const plan of OLD) {
        const { rows } = await client.query<{ id: number }>(
          `INSERT INTO users (email, password_hash, plan, pre_staff_plan)
           VALUES ($1, 'x', $2, $2) RETURNING id`,
          [`${unique(plan)}@example.test`, plan],
        );
        ids.push(rows[0].id);
        await client.query(
          `INSERT INTO gifted_subscriptions (user_id, plan, expires_at)
           VALUES ($1, $2, NOW() + INTERVAL '30 days')`,
          [rows[0].id, plan],
        );
        await client.query(
          `INSERT INTO billing_events (stripe_event_id, occurred_at, kind, user_id, plan)
           VALUES ($1, NOW(), 'payment_succeeded', $2, $3)`,
          [unique("evt"), rows[0].id, plan],
        );
        await client.query(
          `INSERT INTO referrals (referee_email_hash, code, state, source, plan)
           VALUES ($1, 'CODE', 'signed_up', 'link', $2)`,
          [hash(), plan],
        );
        await client.query(
          `INSERT INTO trial_claims (email_hash, state, plan, extra, extra_reason)
           VALUES ($1, 'granted', $2, true, 'plan id migration test')`,
          [hash(), plan],
        );
      }
      // A free account must not be touched.
      const { rows: freeRows } = await client.query<{ id: number }>(
        `INSERT INTO users (email, password_hash, plan) VALUES ($1, 'x', 'free') RETURNING id`,
        [`${unique("free")}@example.test`],
      );
      await client.query(
        `INSERT INTO mrr_snapshots (snapshot_date, mrr_cents, subscribers, past_due, canceling, at_risk_cents, leaving_cents, by_plan)
         VALUES ('1999-01-01', 3500, 4, 0, 0, 0, 0, $1::jsonb)
         ON CONFLICT (snapshot_date) DO UPDATE SET by_plan = EXCLUDED.by_plan`,
        [
          JSON.stringify({
            core_supporter: { subscribers: 1, mrrCents: 500 },
            pro_supporter: { subscribers: 2, mrrCents: 2000 },
            elite_supporter: { subscribers: 1, mrrCents: 2000 },
            free: { subscribers: 0, mrrCents: 0 },
          }),
        ],
      );

      expect(await run(client as never)).toBeGreaterThan(0);

      const { rows: users } = await client.query<{
        id: number;
        plan: string;
        pre_staff_plan: string;
      }>(
        "SELECT id, plan, pre_staff_plan FROM users WHERE id = ANY($1) ORDER BY id",
        [[...ids, freeRows[0].id]],
      );
      expect(users.map((u) => [u.plan, u.pre_staff_plan])).toEqual([
        ["pro", "pro"],
        ["pro", "pro"],
        ["team", "team"],
        ["free", null],
      ]);
      for (const table of [
        "gifted_subscriptions",
        "billing_events",
        "referrals",
        "trial_claims",
      ]) {
        const { rows } = await client.query<{ n: number }>(
          `SELECT COUNT(*)::int AS n FROM ${table} WHERE plan IN ('core_supporter', 'pro_supporter', 'elite_supporter')`,
        );
        expect(rows[0].n, table).toBe(0);
      }
      const { rows: gifts } = await client.query<{ plan: string }>(
        "SELECT plan FROM gifted_subscriptions WHERE user_id = ANY($1) ORDER BY user_id",
        [ids],
      );
      expect(gifts.map((g) => g.plan)).toEqual(["pro", "pro", "team"]);

      const { rows: snap } = await client.query<{ by_plan: unknown }>(
        "SELECT by_plan FROM mrr_snapshots WHERE snapshot_date = '1999-01-01'",
      );
      expect(snap[0].by_plan).toEqual({
        pro: { subscribers: 3, mrrCents: 2500 },
        team: { subscribers: 1, mrrCents: 2000 },
        free: { subscribers: 0, mrrCents: 0 },
      });

      // Idempotent: nothing left to move, through either entry point.
      expect(await run(client as never)).toBe(0);
      await migratePlanIds(client as never);
      const { rows: after } = await client.query<{ plan: string }>(
        "SELECT plan FROM users WHERE id = ANY($1) ORDER BY id",
        [ids],
      );
      expect(after.map((u) => u.plan)).toEqual(["pro", "pro", "team"]);
    } finally {
      await client.query("ROLLBACK");
      client.release();
    }
  });
});
