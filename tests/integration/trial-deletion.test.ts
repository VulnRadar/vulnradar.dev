import { it, expect, vi } from "vitest";
import pool from "@/lib/database/db";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import {
  claimTrial,
  grantExtraTrial,
  trialHash,
} from "@/lib/billing/trial-claims";
import { normaliseEmail } from "@/lib/referrals/abuse";
import { describeIntegration, createUser, unique } from "./_db";

// lib/billing/trial-claims is server-only; Next resolves that import to an
// empty module, plain Node does not.
vi.mock("server-only", () => ({}));

/**
 * What account deletion does to the trial ledger (TR1): the row stays, the
 * person's id goes, the digests stay so the address and the card cannot
 * trial again. Deleting the staff member who allowed an extra must not fail
 * either: their id is nulled, and the row has to stay an extra rather than
 * collide with the person's first trial.
 */

async function deleteAccount(userId: number) {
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

describeIntegration("trial claims across account deletion", () => {
  it("keeps the row with a null user and the digests", async () => {
    const user = await createUser();
    const card = unique("card");
    const claim = await claimTrial({
      userId: user.id,
      email: user.email,
      cardFingerprint: card,
      plan: "core_supporter",
      billingInterval: "year",
    });
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;

    await deleteAccount(user.id);

    const { rows } = await pool.query(
      `SELECT user_id, email_hash, card_fp_hash, plan, billing_interval, state
         FROM trial_claims WHERE id = $1`,
      [claim.id],
    );
    expect(rows[0]).toEqual({
      user_id: null,
      email_hash: trialHash(normaliseEmail(user.email)),
      card_fp_hash: trialHash(card),
      plan: "core_supporter",
      billing_interval: "year",
      state: "claimed",
    });
  });

  it("deletes the staff member who allowed an extra and keeps the extra", async () => {
    const staff = await createUser({ role: "admin" });
    const user = await createUser();
    await claimTrial({
      userId: user.id,
      email: user.email,
      cardFingerprint: unique("card"),
      plan: "pro_supporter",
      billingInterval: "month",
    });
    const grant = await grantExtraTrial({
      userId: user.id,
      grantedBy: staff.id,
      reason: "Charged twice by mistake",
    });
    expect(grant.ok).toBe(true);
    if (!grant.ok) return;

    await deleteAccount(staff.id);

    const { rows } = await pool.query(
      "SELECT extra, extra_granted_by, extra_reason, state FROM trial_claims WHERE id = $1",
      [grant.id],
    );
    expect(rows[0]).toEqual({
      extra: true,
      extra_granted_by: null,
      extra_reason: "Charged twice by mistake",
      state: "granted",
    });
  });
});
