import { it, expect, vi } from "vitest";
import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import { grantExtraTrial } from "@/lib/admin/trial-extra";
import { fetchUserDetailBundle } from "@/lib/admin/user-detail";
import { describeIntegration, createUser, unique } from "./_db";

// lib/billing/trial-claims is server-only; Next resolves that import to an
// empty module, plain Node does not.
vi.mock("server-only", () => ({}));

/**
 * Admin > Users > Billing > "Allow one more trial" against a real PostgreSQL.
 *
 * What a faked pool cannot show: two staff members allowing the extra trial
 * at the same moment. trial_claims' UNIQUE indexes WHERE extra have to leave
 * the person with one 'granted' row, not two, and the loser has to come back
 * as a refusal rather than a 500.
 */

const hash = (seed: string) => createHash("sha256").update(seed).digest("hex");

/** The trial the person already had, the row trial-core's claim writes. */
async function pastTrial(userId: number): Promise<string> {
  const emailHash = hash(unique("email"));
  await pool.query(
    `INSERT INTO trial_claims (user_id, email_hash, card_fp_hash, plan, billing_interval,
                               state, trial_end)
     VALUES ($1, $2, $3, 'core_supporter', 'month', 'ended', NOW() - interval '1 day')`,
    [userId, emailHash, hash(unique("card"))],
  );
  return emailHash;
}

const BILLING_ONLY = {
  scans: false,
  apiKeys: false,
  webhooks: false,
  sessions: false,
  credits: false,
  billing: true,
};

describeIntegration("allowing one more free trial", () => {
  it("leaves one extra when two staff allow it at once", async () => {
    const user = await createUser();
    const a = await createUser({ role: "billing" });
    const b = await createUser({ role: "admin" });
    await pastTrial(user.id);

    const results = await Promise.all([
      grantExtraTrial({ userId: user.id, staffId: a.id, reason: "first" }),
      grantExtraTrial({ userId: user.id, staffId: b.id, reason: "second" }),
    ]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok)).toEqual([
      expect.objectContaining({ ok: false, status: 409 }),
    ]);

    const { rows } = await pool.query(
      `SELECT state, plan, extra_reason FROM trial_claims
        WHERE user_id = $1 AND extra`,
      [user.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ state: "granted", plan: null });
  });

  it("refuses a second extra later, and one for someone who never trialled", async () => {
    const user = await createUser();
    const staff = await createUser({ role: "billing" });
    await pastTrial(user.id);

    expect(
      await grantExtraTrial({
        userId: user.id,
        staffId: staff.id,
        reason: "x",
      }),
    ).toEqual({ ok: true });
    const again = await grantExtraTrial({
      userId: user.id,
      staffId: staff.id,
      reason: "y",
    });
    expect(again).toMatchObject({ ok: false, status: 409 });

    const fresh = await createUser();
    const none = await grantExtraTrial({
      userId: fresh.id,
      staffId: staff.id,
      reason: "z",
    });
    expect(none).toMatchObject({ ok: false, status: 409 });
    const { rows } = await pool.query(
      "SELECT 1 FROM trial_claims WHERE user_id = $1",
      [fresh.id],
    );
    expect(rows).toHaveLength(0);
  });

  it("shows the trial and the extra on the billing card's read model", async () => {
    const user = await createUser();
    const staff = await createUser({ role: "billing" });

    let bundle = await fetchUserDetailBundle(user.id, BILLING_ONLY);
    expect(bundle?.billing?.trial).toEqual({
      last: null,
      extra: null,
      canGrantExtra: false,
    });

    await pastTrial(user.id);
    bundle = await fetchUserDetailBundle(user.id, BILLING_ONLY);
    expect(bundle?.billing?.trial.last).toMatchObject({
      state: "ended",
      plan: "core_supporter",
    });
    expect(bundle?.billing?.trial.canGrantExtra).toBe(true);

    await grantExtraTrial({
      userId: user.id,
      staffId: staff.id,
      reason: "Card was declined",
    });
    bundle = await fetchUserDetailBundle(user.id, BILLING_ONLY);
    // The granted row has no plan, so the latest trial is still the old one.
    expect(bundle?.billing?.trial.last?.state).toBe("ended");
    expect(bundle?.billing?.trial.extra).toEqual({
      reason: "Card was declined",
      used: false,
    });
    expect(bundle?.billing?.trial.canGrantExtra).toBe(false);
  });
});
