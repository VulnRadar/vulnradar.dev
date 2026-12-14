import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import { describeIntegration, createUser } from "./_db";
import { freshCode, freshHash, insertReferral } from "./_referrals";

/**
 * What account deletion does to referral data (RF10), against the real
 * foreign keys: a referrer's unpaid rewards are forfeited, paid ones stay
 * with nobody's id on them, the code and its click counts go; a referee's
 * row stays with the email digest that keeps the address from being referred
 * again.
 */

async function erase(userId: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await deleteUserAccountData(client, userId);
    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function row(id: number) {
  const { rows } = await pool.query<{
    state: string;
    reject_reason: string | null;
    referrer_user_id: number | null;
    referee_user_id: number | null;
    referee_email_hash: string;
  }>(
    `SELECT state, reject_reason, referrer_user_id, referee_user_id, referee_email_hash
       FROM referrals WHERE id = $1`,
    [id],
  );
  return rows[0];
}

describeIntegration("account deletion and referrals", () => {
  it("forfeits a deleted referrer's unpaid rewards and keeps the paid one anonymous", async () => {
    const referrer = await createUser();
    const code = freshCode();
    await pool.query(
      "INSERT INTO referral_codes (user_id, code, terms_version) VALUES ($1, $2, '1.0')",
      [referrer.id, code],
    );
    await pool.query(
      "INSERT INTO referral_click_days (code, day, clicks) VALUES ($1, CURRENT_DATE, 3), ($1, CURRENT_DATE - 1, 2)",
      [code],
    );
    const signedUp = await insertReferral({
      referrerId: referrer.id,
      state: "signed_up",
      code,
    });
    const pending = await insertReferral({
      referrerId: referrer.id,
      state: "pending_payout",
      code,
    });
    const paid = await insertReferral({
      referrerId: referrer.id,
      state: "paid",
      code,
    });

    await erase(referrer.id);

    for (const id of [signedUp, pending]) {
      expect(await row(id)).toMatchObject({
        state: "rejected",
        reject_reason: "referrer_deleted",
        referrer_user_id: null,
      });
      const { rows } = await pool.query(
        "SELECT to_state, actor_kind, reason FROM referral_events WHERE referral_id = $1",
        [id],
      );
      expect(rows).toEqual([
        {
          to_state: "rejected",
          actor_kind: "system",
          reason: "referrer_deleted",
        },
      ]);
    }
    expect(await row(paid)).toMatchObject({
      state: "paid",
      reject_reason: null,
      referrer_user_id: null,
    });

    const codes = await pool.query(
      "SELECT 1 FROM referral_codes WHERE code = $1",
      [code],
    );
    expect(codes.rows).toHaveLength(0);
    const clicks = await pool.query(
      "SELECT 1 FROM referral_click_days WHERE code = $1",
      [code],
    );
    expect(clicks.rows).toHaveLength(0);
  });

  it("keeps a deleted referee's row, with no referee and the email digest", async () => {
    const referrer = await createUser();
    const referee = await createUser();
    const hash = freshHash();
    const id = await insertReferral({
      referrerId: referrer.id,
      refereeId: referee.id,
      state: "pending_payout",
      emailHash: hash,
    });

    await erase(referee.id);

    expect(await row(id)).toEqual({
      state: "pending_payout",
      reject_reason: null,
      referrer_user_id: referrer.id,
      referee_user_id: null,
      referee_email_hash: hash,
    });
  });
});
