import { createHmac } from "node:crypto";
import type { PoolClient } from "pg";
import { serverHashKey } from "@/lib/auth/token-hash";
import {
  canTransition,
  type ReferralReason,
  type ReferralState,
} from "@/lib/referrals/states";

/**
 * The one writer of referrals.state and referral_events.
 *
 * Every move a referral makes goes through transition(), which locks the row,
 * refuses a move the state machine does not allow or that no longer starts
 * from the state the caller saw, and writes the event in the same statement
 * sequence as the state. Money moves on these states (a payout, a clawback),
 * so two writers racing on one row, or Stripe sending the same event twice,
 * must end with one move and one event, not two.
 *
 * Callers own the transaction: the row lock holds until they commit.
 */

type Queryable = Pick<PoolClient, "query">;

export type ReferralActor =
  { kind: "system" } | { kind: "stripe" } | { kind: "staff"; userId: number };

/**
 * - moved: the row is in `to` and the event is written.
 * - duplicate: this Stripe event already moved this referral; nothing changed.
 * - stale: the row is no longer in `from` (another writer got there first).
 * - illegal: the state machine has no such move.
 * - missing: no referral with that id.
 */
export type TransitionResult =
  "moved" | "duplicate" | "stale" | "illegal" | "missing";

export interface ReferralMove {
  from: ReferralState;
  to: ReferralState;
  actor: ReferralActor;
  stripeEventId?: string;
  reason?: ReferralReason;
  amountCents?: number;
}

function actorUserId(actor: ReferralActor): number | null {
  return actor.kind === "staff" ? actor.userId : null;
}

export async function transition(
  client: Queryable,
  referralId: number,
  move: ReferralMove,
): Promise<TransitionResult> {
  const { from, to, actor, stripeEventId, reason, amountCents } = move;
  if (!canTransition(from, to)) return "illegal";

  const locked = await client.query<{ state: ReferralState }>(
    "SELECT state FROM referrals WHERE id = $1 FOR UPDATE",
    [referralId],
  );
  if (locked.rows.length === 0) return "missing";

  // Before the state check: a replay arrives after the first delivery moved
  // the row, so it would otherwise read as stale rather than as the replay
  // it is.
  if (stripeEventId) {
    const seen = await client.query(
      "SELECT 1 FROM referral_events WHERE referral_id = $1 AND stripe_event_id = $2",
      [referralId, stripeEventId],
    );
    if (seen.rows.length > 0) return "duplicate";
  }
  if (locked.rows[0].state !== from) return "stale";

  const event = await client.query(
    `INSERT INTO referral_events
       (referral_id, from_state, to_state, actor_kind, actor_user_id,
        stripe_event_id, reason, amount_cents)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     ON CONFLICT (stripe_event_id, referral_id) DO NOTHING
     RETURNING id`,
    [
      referralId,
      from,
      to,
      actor.kind,
      actorUserId(actor),
      stripeEventId ?? null,
      reason ?? null,
      amountCents ?? null,
    ],
  );
  if (event.rows.length === 0) return "duplicate";

  // The timestamp that belongs to the state is set here when the caller has
  // not already set it; the amounts and Stripe ids are the caller's to write.
  await client.query(
    `UPDATE referrals
        -- $2 is cast once per use: state is varchar and the literals are
        -- text, so an uncast $2 gets two different deduced types.
        SET state = $2::text,
            reject_reason = CASE WHEN $2::text = 'rejected' THEN $3 ELSE reject_reason END,
            converted_at = CASE WHEN $2::text = 'converted' THEN COALESCE(converted_at, now()) ELSE converted_at END,
            paid_at = CASE WHEN $2::text = 'paid' THEN COALESCE(paid_at, now()) ELSE paid_at END,
            reversed_at = CASE WHEN $2::text = 'reversed' THEN COALESCE(reversed_at, now()) ELSE reversed_at END,
            updated_at = now()
      WHERE id = $1`,
    [referralId, to, reason ?? null],
  );
  return "moved";
}

/** A hold only means something while a reward can still be paid. */
const HOLDABLE: readonly ReferralState[] = [
  "signed_up",
  "converted",
  "pending_payout",
];

export type HoldResult = "moved" | "unchanged" | "illegal" | "missing";

/**
 * Put a referral on hold for staff review, or release it. The state does not
 * change, so the event records from_state equal to to_state.
 */
export async function setHold(
  client: Queryable,
  referralId: number,
  onHold: boolean,
  reason: ReferralReason,
  actor: ReferralActor,
): Promise<HoldResult> {
  const locked = await client.query<{
    state: ReferralState;
    on_hold: boolean;
  }>("SELECT state, on_hold FROM referrals WHERE id = $1 FOR UPDATE", [
    referralId,
  ]);
  const row = locked.rows[0];
  if (!row) return "missing";
  if (!HOLDABLE.includes(row.state)) return "illegal";
  if (row.on_hold === onHold) return "unchanged";

  await client.query(
    `UPDATE referrals
        SET on_hold = $2,
            hold_reason = CASE WHEN $2 THEN $3 ELSE NULL END,
            updated_at = now()
      WHERE id = $1`,
    [referralId, onHold, reason],
  );
  await client.query(
    `INSERT INTO referral_events
       (referral_id, from_state, to_state, actor_kind, actor_user_id, reason)
     VALUES ($1, $2, $2, $3, $4, $5)`,
    [referralId, row.state, actor.kind, actorUserId(actor), reason],
  );
  return "moved";
}

/**
 * The keyed digest stored for a referee's normalised email and a card
 * fingerprint, so the table alone gives back neither.
 *
 * Keyed with the server secret every other stored digest uses
 * (lib/auth/token-hash.ts), through a referral-only subkey so a digest here
 * can never be matched against one stored elsewhere. Unlike the token digests
 * it refuses to run unkeyed: an unkeyed hash of an email address is the
 * address to anyone with a word list, and these rows are kept for good.
 * Rotating the secret changes every digest, so a referee seen before the
 * rotation could be referred again once.
 */
export function referralHash(value: string): string {
  const secret = serverHashKey();
  if (!secret) {
    throw new Error(
      "Referral digests need AUTH_SECRET or API_KEY_ENCRYPTION_KEY to be set",
    );
  }
  const key = createHmac("sha256", secret)
    .update("vulnradar:referrals:v1")
    .digest();
  return createHmac("sha256", key).update(value).digest("hex");
}
