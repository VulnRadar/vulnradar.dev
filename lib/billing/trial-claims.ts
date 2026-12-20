import "server-only";
import { createHmac } from "node:crypto";
import pool from "@/lib/database/db";
import { serverHashKey } from "@/lib/auth/token-hash";
import { normaliseEmail } from "@/lib/referrals/abuse";

/**
 * The trial ledger's one writer (TR1, TR11, TR12). One trial per person ever
 * is held by the partial UNIQUE indexes on trial_claims, so claimTrial is a
 * plain INSERT whose unique violation names the reason; two checkouts racing
 * for the same account, address or card end with one row.
 */

/** The CHECK in lib/database/schema/07-trials.mjs; the unit test keeps the
 *  two equal. 'granted' is an extra not yet started. */
export const TRIAL_STATES = [
  "granted",
  "claimed",
  "trialing",
  "converted",
  "canceled",
  "ended",
  "failed",
] as const;

export type TrialState = (typeof TRIAL_STATES)[number];

export type TrialUsedReason = "used_account" | "used_email" | "used_card";

const USED_BY_INDEX: Record<string, TrialUsedReason> = {
  uq_trial_claims_user: "used_account",
  uq_trial_claims_email: "used_email",
  uq_trial_claims_card: "used_card",
};

const EXTRA_INDEXES = new Set([
  "uq_trial_claims_extra_user",
  "uq_trial_claims_extra_email",
]);

/**
 * The keyed digest stored for a normalised email or a card fingerprint.
 * Derived like lib/referrals/ledger.ts referralHash, from the same server
 * secret through a trial-only subkey, so a digest here never matches one in
 * the referral tables. Refuses to run unkeyed for the same reason: these rows
 * are kept for good, and an unkeyed hash of an address is the address.
 */
export function trialHash(value: string): string {
  const secret = serverHashKey();
  if (!secret) {
    throw new Error(
      "Trial digests need AUTH_SECRET or API_KEY_ENCRYPTION_KEY to be set",
    );
  }
  const key = createHmac("sha256", secret)
    .update("vulnradar:trials:v1")
    .digest();
  return createHmac("sha256", key).update(value).digest("hex");
}

function violatedIndex(err: unknown): string | null {
  const e = err as { code?: string; constraint?: string } | null;
  return e?.code === "23505" && e.constraint ? e.constraint : null;
}

export interface TrialClaimInput {
  userId: number;
  email: string;
  cardFingerprint: string;
  plan: string;
  billingInterval: string;
}

export type ClaimResult =
  | { ok: true; id: number; extra: boolean }
  | { ok: false; reason: TrialUsedReason };

/**
 * Claim the person's one trial, or the extra staff allowed them when the
 * first is spent. The extra is taken only after the ordinary claim was
 * refused, so a person who never trialled keeps their extra for later.
 */
export async function claimTrial(input: TrialClaimInput): Promise<ClaimResult> {
  const emailHash = trialHash(normaliseEmail(input.email));
  const cardHash = trialHash(input.cardFingerprint);
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO trial_claims
         (user_id, email_hash, card_fp_hash, plan, billing_interval, state)
       VALUES ($1, $2, $3, $4, $5, 'claimed')
       RETURNING id`,
      [input.userId, emailHash, cardHash, input.plan, input.billingInterval],
    );
    return { ok: true, id: Number(rows[0].id), extra: false };
  } catch (err) {
    const reason = USED_BY_INDEX[violatedIndex(err) ?? ""];
    if (!reason) throw err;
    const { rows } = await pool.query<{ id: string }>(
      `UPDATE trial_claims
          SET state = 'claimed', card_fp_hash = $2, plan = $3,
              billing_interval = $4, updated_at = now()
        WHERE user_id = $1 AND extra AND state = 'granted'
        RETURNING id`,
      [input.userId, cardHash, input.plan, input.billingInterval],
    );
    if (rows[0]) return { ok: true, id: Number(rows[0].id), extra: true };
    if (reason === "used_account") return { ok: false, reason };
    // Two racing inserts for one account can trip the email or card index
    // first, depending on timing; the account is the reason the person knows.
    const own = await pool.query(
      "SELECT 1 FROM trial_claims WHERE user_id = $1 AND NOT extra",
      [input.userId],
    );
    return { ok: false, reason: own.rows.length ? "used_account" : reason };
  }
}

/**
 * Undo a claim whose subscription was never created, so nothing stops the
 * person trying again. Only from 'claimed': a 'failed' row has a Stripe
 * subscription that must stay traceable. An extra goes back to 'granted'
 * rather than away, so a Stripe error never costs the person staff's grant.
 */
export async function releaseClaim(id: number): Promise<boolean> {
  const { rows } = await pool.query<{ n: number }>(
    `WITH regrant AS (
       UPDATE trial_claims
          SET state = 'granted', card_fp_hash = NULL, plan = NULL,
              billing_interval = NULL, updated_at = now()
        WHERE id = $1 AND state = 'claimed' AND extra
        RETURNING id
     ), dropped AS (
       DELETE FROM trial_claims
        WHERE id = $1 AND state = 'claimed' AND NOT extra
        RETURNING id
     )
     SELECT (SELECT count(*) FROM regrant)::int
          + (SELECT count(*) FROM dropped)::int AS n`,
    [id],
  );
  return Number(rows[0]?.n ?? 0) > 0;
}

async function move(
  id: number,
  to: TrialState,
  from: TrialState[],
  set = "",
  params: unknown[] = [],
): Promise<boolean> {
  const { rowCount } = await pool.query(
    `UPDATE trial_claims
        SET state = $2, updated_at = now()${set}
      WHERE id = $1 AND state = ANY($3::text[])`,
    [id, to, from, ...params],
  );
  return (rowCount ?? 0) > 0;
}

/*
 * The moves below each run once: a repeat finds the row already moved and
 * changes nothing, so a replayed webhook or a retried request is harmless.
 * Only converted and ended are final. The moves Stripe drives after the trial
 * starts (cancel, uncancel, convert, end) live in trial-lifecycle.ts, where a
 * canceled trial can go back to trialing or on to converted or ended.
 */

/** Stripe created the subscription but recording it failed. */
export function markFailed(id: number, subscriptionId: string) {
  return move(id, "failed", ["claimed"], ", stripe_subscription_id = $4", [
    subscriptionId,
  ]);
}

export function markTrialing(
  id: number,
  sub: { subscriptionId: string; trialEnd: Date },
) {
  return move(
    id,
    "trialing",
    ["claimed", "failed"],
    ", stripe_subscription_id = $4, trial_end = $5",
    [sub.subscriptionId, sub.trialEnd],
  );
}

export type GrantResult =
  { ok: true; id: number } | { ok: false; reason: "extra_used" | "no_account" };

/**
 * TR11: allow a person one more trial. Writes a 'granted' row the person's
 * next claim turns into their trial. One per person, by account and by
 * address, held by the two UNIQUE indexes WHERE extra, so two staff granting
 * at once leave one.
 */
export async function grantExtraTrial(input: {
  userId: number;
  grantedBy: number;
  reason: string;
}): Promise<GrantResult> {
  const user = await pool.query<{ email: string }>(
    "SELECT email FROM users WHERE id = $1",
    [input.userId],
  );
  if (!user.rows[0]) return { ok: false, reason: "no_account" };
  try {
    const { rows } = await pool.query<{ id: string }>(
      `INSERT INTO trial_claims
         (user_id, email_hash, state, extra, extra_granted_by, extra_reason)
       VALUES ($1, $2, 'granted', true, $3, $4)
       RETURNING id`,
      [
        input.userId,
        trialHash(normaliseEmail(user.rows[0].email)),
        input.grantedBy,
        input.reason,
      ],
    );
    return { ok: true, id: Number(rows[0].id) };
  } catch (err) {
    if (EXTRA_INDEXES.has(violatedIndex(err) ?? "")) {
      return { ok: false, reason: "extra_used" };
    }
    throw err;
  }
}
