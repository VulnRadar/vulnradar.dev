import { it, expect } from "vitest";
import pool from "@/lib/database/db";
import { transition, type ReferralMove } from "@/lib/referrals/ledger";
import { describeIntegration, createUser } from "./_db";
import { freshHash, insertReferral } from "./_referrals";

/**
 * The ledger against a real PostgreSQL. What a faked pool cannot answer: does
 * the FOR UPDATE really serialise two writers on one row, does the UNIQUE on
 * (stripe_event_id, referral_id) really stop a replay, and do the CHECKs and
 * the lifetime UNIQUE on the email digest hold.
 */

/** One transition in its own transaction on its own connection. */
async function inTransaction(referralId: number, move: ReferralMove) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await transition(client, referralId, move);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}

async function events(referralId: number) {
  const { rows } = await pool.query<{
    from_state: string;
    to_state: string;
    stripe_event_id: string | null;
  }>(
    "SELECT from_state, to_state, stripe_event_id FROM referral_events WHERE referral_id = $1 ORDER BY id",
    [referralId],
  );
  return rows;
}

async function stateOf(referralId: number): Promise<string> {
  const { rows } = await pool.query<{ state: string }>(
    "SELECT state FROM referrals WHERE id = $1",
    [referralId],
  );
  return rows[0].state;
}

describeIntegration("referral ledger", () => {
  it("lets exactly one of two racing moves out of pending_payout win", async () => {
    const referrer = await createUser();
    const id = await insertReferral({
      referrerId: referrer.id,
      state: "pending_payout",
    });

    const results = await Promise.all([
      inTransaction(id, {
        from: "pending_payout",
        to: "paid",
        actor: { kind: "system" },
        amountCents: 500,
      }),
      inTransaction(id, {
        from: "pending_payout",
        to: "reversed",
        actor: { kind: "stripe" },
        stripeEventId: "evt_race_refund",
        reason: "refunded",
      }),
    ]);

    expect([...results].sort()).toEqual(["moved", "stale"]);
    const written = await events(id);
    expect(written).toHaveLength(1);
    expect(written[0].from_state).toBe("pending_payout");
    expect(await stateOf(id)).toBe(written[0].to_state);
  });

  it("moves the row once when the same Stripe event arrives twice at once", async () => {
    const referrer = await createUser();
    const id = await insertReferral({
      referrerId: referrer.id,
      state: "pending_payout",
    });
    const move: ReferralMove = {
      from: "pending_payout",
      to: "reversed",
      actor: { kind: "stripe" },
      stripeEventId: "evt_replayed",
      reason: "disputed",
    };

    const results = await Promise.all([
      inTransaction(id, move),
      inTransaction(id, move),
    ]);
    expect([...results].sort()).toEqual(["duplicate", "moved"]);
    // And once more, after both committed.
    expect(await inTransaction(id, move)).toBe("duplicate");

    expect(await events(id)).toEqual([
      {
        from_state: "pending_payout",
        to_state: "reversed",
        stripe_event_id: "evt_replayed",
      },
    ]);
    const { rows } = await pool.query(
      "SELECT reversed_at FROM referrals WHERE id = $1",
      [id],
    );
    expect(rows[0].reversed_at).not.toBeNull();
  });

  it("refuses a second referral for an address whose first referee is gone", async () => {
    const referrer = await createUser();
    const referee = await createUser();
    const hash = freshHash();
    await insertReferral({
      referrerId: referrer.id,
      refereeId: referee.id,
      state: "paid",
      emailHash: hash,
    });
    await pool.query("DELETE FROM users WHERE id = $1", [referee.id]);

    const again = await createUser();
    await expect(
      insertReferral({
        referrerId: referrer.id,
        refereeId: again.id,
        state: "signed_up",
        emailHash: hash,
      }),
    ).rejects.toMatchObject({ code: "23505" });
  });

  it("refuses a state the machine does not have", async () => {
    const referrer = await createUser();
    await expect(
      pool.query(
        `INSERT INTO referrals (referrer_user_id, referee_email_hash, code, state, source)
         VALUES ($1, $2, 'ABCDEFGH', 'clicked', 'link')`,
        [referrer.id, freshHash()],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("lets lifecycle_emails record the four referral mails", async () => {
    const member = await createUser();
    for (const kind of [
      "referral_welcome",
      "referral_signups",
      "referral_earned",
      "referral_reversed",
    ]) {
      await pool.query(
        "INSERT INTO lifecycle_emails (user_id, kind, subject_key) VALUES ($1, $2, 'r1')",
        [member.id, kind],
      );
    }
    const { rows } = await pool.query(
      "SELECT kind FROM lifecycle_emails WHERE user_id = $1",
      [member.id],
    );
    expect(rows).toHaveLength(4);
  });
});
