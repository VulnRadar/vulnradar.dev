import pool from "@/lib/database/db";

export type ExtraTrialOutcome =
  { ok: true } | { ok: false; status: 409; error: string };

/**
 * Allows a person who already used their free trial one more (TR11).
 *
 * Nothing is billed or started here. The grant is a 'claimed' placeholder in
 * trial_claims with an empty plan, carrying who allowed it and why; the
 * person's next trial claim takes that row over instead of inserting one.
 * The placeholder copies the hashes of the trial they already had: the unique
 * indexes skip rows with extra_granted_by set, so the copy collides with
 * nothing, and no hash has to be derived twice in two places.
 *
 * One extra per person ever: the check below looks for any extra on the
 * account or on the same email hash, and runs under a lock on that hash, so
 * two staff granting at once leave one row.
 */
export async function grantExtraTrial(input: {
  userId: number;
  staffId: number;
  reason: string;
}): Promise<ExtraTrialOutcome> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const used = await client.query<{
      email_hash: string;
      card_fp_hash: string;
    }>(
      `SELECT email_hash, card_fp_hash FROM trial_claims
        WHERE user_id = $1 AND extra_granted_by IS NULL
        ORDER BY id LIMIT 1`,
      [input.userId],
    );
    const first = used.rows[0];
    if (!first) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        error:
          "They have not used a free trial, so there is nothing to allow again.",
      };
    }
    await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      `trial-extra:${first.email_hash}`,
    ]);
    const existing = await client.query(
      `SELECT 1 FROM trial_claims
        WHERE extra_granted_by IS NOT NULL
          AND (user_id = $1 OR email_hash = $2)
        LIMIT 1`,
      [input.userId, first.email_hash],
    );
    if ((existing.rowCount ?? 0) > 0) {
      await client.query("ROLLBACK");
      return {
        ok: false,
        status: 409,
        error:
          "This person was already allowed one more trial. It can be granted once.",
      };
    }
    await client.query(
      `INSERT INTO trial_claims (user_id, email_hash, card_fp_hash, plan, billing_interval,
                                 state, extra_granted_by, extra_reason)
       VALUES ($1, $2, $3, '', '', 'claimed', $4, $5)`,
      [
        input.userId,
        first.email_hash,
        first.card_fp_hash,
        input.staffId,
        input.reason,
      ],
    );
    await client.query("COMMIT");
    return { ok: true };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
