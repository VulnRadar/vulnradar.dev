import { it, expect, vi } from "vitest";
import pool from "@/lib/database/db";
import { deleteUserAccountData } from "@/lib/auth/account-deletion";
import {
  claimTrial,
  grantExtraTrial,
  releaseClaim,
  trialHash,
  type TrialClaimInput,
} from "@/lib/billing/trial-claims";
import { describeIntegration, createUser, unique } from "./_db";

// lib/billing/trial-claims is server-only; Next resolves that import to an
// empty module, plain Node does not.
vi.mock("server-only", () => ({}));

/**
 * One trial per person, against the real boot schema. What a faked pool
 * cannot answer: do the partial UNIQUE indexes really leave one row when ten
 * claims race for the same account, address or card, does a deleted
 * account's row still refuse its address and card, and do the extra indexes
 * hold a person to one extra.
 */

async function claimFor(over: Partial<TrialClaimInput> = {}) {
  const user = over.userId ? { id: over.userId } : await createUser();
  return claimTrial({
    userId: user.id,
    email: `${unique("trial")}@example.test`,
    cardFingerprint: unique("fp"),
    plan: "pro_supporter",
    billingInterval: "month",
    ...over,
  });
}

async function count(where: string, params: unknown[]): Promise<number> {
  const { rows } = await pool.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM trial_claims WHERE ${where}`,
    params,
  );
  return rows[0].n;
}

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

describeIntegration("trial claims", () => {
  it("leaves one row when ten claims race for one account", async () => {
    const user = await createUser();
    const results = await Promise.all(
      Array.from({ length: 10 }, () => claimFor({ userId: user.id })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).map((r) => !r.ok && r.reason)).toEqual(
      Array(9).fill("used_account"),
    );
    expect(await count("user_id = $1", [user.id])).toBe(1);
  });

  it("leaves one row when ten accounts race with one normalised address", async () => {
    const local = unique("same").replaceAll("-", "");
    const spellings = Array.from(
      { length: 10 },
      (_, i) => `${local.slice(0, 3)}.${local.slice(3)}+t${i}@googlemail.com`,
    );
    const results = await Promise.all(
      spellings.map((email) => claimFor({ email })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).map((r) => !r.ok && r.reason)).toEqual(
      Array(9).fill("used_email"),
    );
    expect(
      await count("email_hash = $1", [trialHash(`${local}@gmail.com`)]),
    ).toBe(1);
  });

  it("leaves one row when ten accounts race with one card", async () => {
    const card = unique("card");
    const results = await Promise.all(
      Array.from({ length: 10 }, () => claimFor({ cardFingerprint: card })),
    );
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.filter((r) => !r.ok).map((r) => !r.ok && r.reason)).toEqual(
      Array(9).fill("used_card"),
    );
    expect(await count("card_fp_hash = $1", [trialHash(card)])).toBe(1);
  });

  it("still refuses a deleted account's address and card", async () => {
    const user = await createUser();
    const email = `${unique("gone")}@example.test`;
    const card = unique("card");
    expect(
      await claimFor({ userId: user.id, email, cardFingerprint: card }),
    ).toMatchObject({ ok: true });
    await deleteAccount(user.id);

    expect(await claimFor({ email })).toEqual({
      ok: false,
      reason: "used_email",
    });
    expect(await claimFor({ cardFingerprint: card })).toEqual({
      ok: false,
      reason: "used_card",
    });
  });

  it("frees nothing but its own row when a claim is released", async () => {
    const user = await createUser();
    const first = await claimFor({ userId: user.id });
    expect(first.ok).toBe(true);
    if (!first.ok) return;
    expect(await releaseClaim(first.id)).toBe(true);
    expect(await count("id = $1", [first.id])).toBe(0);
    expect(await claimFor({ userId: user.id })).toMatchObject({ ok: true });
  });

  it("accepts one extra per person and refuses a second", async () => {
    const staff = await createUser({ role: "admin" });
    const user = await createUser();
    const first = await claimFor({ userId: user.id, email: user.email });
    expect(first.ok).toBe(true);

    const grants = await Promise.all([
      grantExtraTrial({ userId: user.id, grantedBy: staff.id, reason: "one" }),
      grantExtraTrial({ userId: user.id, grantedBy: staff.id, reason: "two" }),
    ]);
    expect(grants.filter((g) => g.ok)).toHaveLength(1);
    expect(grants.find((g) => !g.ok)).toEqual({
      ok: false,
      reason: "extra_used",
    });

    const extra = await claimFor({ userId: user.id, email: user.email });
    expect(extra).toMatchObject({ ok: true, extra: true });
    // The same account and the same address, both spent: Postgres names the
    // index it checks first, and that order follows index creation, which a
    // restore (sql-backup.test.ts runs one earlier) changes. Either is the
    // refusal.
    const third = await claimFor({ userId: user.id, email: user.email });
    expect(third.ok).toBe(false);
    expect(["used_account", "used_email"]).toContain(
      (third as { reason: string }).reason,
    );
    expect(
      await grantExtraTrial({
        userId: user.id,
        grantedBy: staff.id,
        reason: "three",
      }),
    ).toEqual({ ok: false, reason: "extra_used" });
  });

  it("gives an extra back to the person when its checkout fails", async () => {
    const staff = await createUser({ role: "admin" });
    const user = await createUser();
    await claimFor({ userId: user.id, email: user.email });
    await grantExtraTrial({
      userId: user.id,
      grantedBy: staff.id,
      reason: "r",
    });
    const extra = await claimFor({ userId: user.id, email: user.email });
    expect(extra).toMatchObject({ ok: true, extra: true });
    if (!extra.ok) return;

    expect(await releaseClaim(extra.id)).toBe(true);
    const { rows } = await pool.query<{
      state: string;
      card_fp_hash: string | null;
    }>("SELECT state, card_fp_hash FROM trial_claims WHERE id = $1", [
      extra.id,
    ]);
    expect(rows[0]).toEqual({ state: "granted", card_fp_hash: null });
    expect(
      await claimFor({ userId: user.id, email: user.email }),
    ).toMatchObject({ ok: true, extra: true });
  });

  it("refuses a state the ledger does not have and a claim without a card", async () => {
    const user = await createUser();
    await expect(
      pool.query(
        `INSERT INTO trial_claims (user_id, email_hash, card_fp_hash, plan, billing_interval, state)
         VALUES ($1, $2, $2, 'pro_supporter', 'month', 'pending')`,
        [user.id, trialHash(unique("x"))],
      ),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      pool.query(
        `INSERT INTO trial_claims (user_id, email_hash, state)
         VALUES ($1, $2, 'claimed')`,
        [user.id, trialHash(unique("y"))],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("lets lifecycle_emails record the trial ending mail", async () => {
    const user = await createUser();
    await pool.query(
      "INSERT INTO lifecycle_emails (user_id, kind, subject_key) VALUES ($1, 'trial_ending', 't1')",
      [user.id],
    );
    expect(
      await pool.query(
        "SELECT 1 FROM lifecycle_emails WHERE user_id = $1 AND kind = 'trial_ending'",
        [user.id],
      ),
    ).toMatchObject({ rowCount: 1 });
  });
});
