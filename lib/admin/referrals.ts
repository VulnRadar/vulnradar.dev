/**
 * Admin > Referrals: the program totals, the referral list with each row's
 * history, and the staff actions (RF13).
 *
 * Every state change goes through the ledger (transition() and setHold() in
 * lib/referrals/ledger.ts) with a staff actor, so a staff action is one more
 * event in the row's history and the state machine is the same one Stripe and
 * the workers obey. Reversing a paid row is the claw-back of
 * lib/referrals/payout.ts, not a copy of it.
 */
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { setHold, transition } from "@/lib/referrals/ledger";
import { inTransaction } from "@/lib/referrals/conversion";
import { clawBackReferral } from "@/lib/referrals/payout";
import { isReferralState } from "@/lib/referrals/states";
import {
  referralActionAllowed,
  type ReferralListFilters,
  type ReferralEventRow,
  type ReferralRow,
  type ReferralStaffAction,
  type ReferralTotals,
  type ReferralTotalsWindow,
} from "./referrals-shared";

const money = (v: unknown) => Number(v ?? 0);

/**
 * All time and the last 30 days. Each figure is dated by the moment it is
 * about (the sign-up, the payment, the payout, the reversal, the expiry), so
 * "last 30 days" means the same thing the InfoHint beside it says.
 */
export async function readReferralTotals(): Promise<ReferralTotals> {
  const [sums, reasons] = await Promise.all([
    pool.query(
      `SELECT
         COUNT(*)::int AS signups,
         COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS signups_30,
         COUNT(*) FILTER (WHERE converted_at IS NOT NULL)::int AS conversions,
         COUNT(*) FILTER (WHERE converted_at >= now() - interval '30 days')::int AS conversions_30,
         COUNT(*) FILTER (WHERE on_hold AND state NOT IN ('reversed', 'rejected'))::int AS on_hold,
         COUNT(*) FILTER (WHERE on_hold AND state NOT IN ('reversed', 'rejected')
                            AND created_at >= now() - interval '30 days')::int AS on_hold_30,
         COALESCE(SUM(discount_cents) FILTER (WHERE converted_at IS NOT NULL), 0)::bigint AS discount,
         COALESCE(SUM(discount_cents) FILTER (WHERE converted_at >= now() - interval '30 days'), 0)::bigint AS discount_30,
         COALESCE(SUM(reward_cents) FILTER (WHERE state = 'pending_payout'), 0)::bigint AS pending,
         COALESCE(SUM(reward_cents) FILTER (WHERE state = 'pending_payout'
                                              AND converted_at >= now() - interval '30 days'), 0)::bigint AS pending_30,
         COALESCE(SUM(reward_cents) FILTER (WHERE paid_at IS NOT NULL), 0)::bigint AS paid,
         COALESCE(SUM(reward_cents) FILTER (WHERE paid_at >= now() - interval '30 days'), 0)::bigint AS paid_30,
         COALESCE(SUM(clawback_cents), 0)::bigint AS clawed,
         COALESCE(SUM(clawback_cents) FILTER (WHERE reversed_at >= now() - interval '30 days'), 0)::bigint AS clawed_30,
         COALESCE(SUM(expired_cents), 0)::bigint AS expired,
         COALESCE(SUM(expired_cents) FILTER (WHERE credit_expires_at >= now() - interval '30 days'), 0)::bigint AS expired_30
       FROM referrals`,
    ),
    pool.query<{ reason: string; all_time: number; recent: number }>(
      `SELECT COALESCE(reject_reason, 'unknown') AS reason,
              COUNT(*)::int AS all_time,
              COUNT(*) FILTER (WHERE created_at >= now() - interval '30 days')::int AS recent
         FROM referrals
        WHERE state = 'rejected'
        GROUP BY 1
        ORDER BY 2 DESC, 1`,
    ),
  ]);
  const s = sums.rows[0] ?? {};
  const window = (suffix: "" | "_30"): ReferralTotalsWindow => ({
    signups: Number(s[`signups${suffix}`] ?? 0),
    notQualified: reasons.rows
      .map((r) => ({
        reason: r.reason,
        count: suffix ? r.recent : r.all_time,
      }))
      .filter((r) => r.count > 0),
    conversions: Number(s[`conversions${suffix}`] ?? 0),
    onHold: Number(s[`on_hold${suffix}`] ?? 0),
    discountCents: money(s[`discount${suffix}`]),
    pendingCents: money(s[`pending${suffix}`]),
    paidCents: money(s[`paid${suffix}`]),
    clawedBackCents: money(s[`clawed${suffix}`]),
    expiredCents: money(s[`expired${suffix}`]),
  });
  return { allTime: window(""), last30Days: window("_30") };
}

const iso = (v: Date | string | null) =>
  v === null ? null : new Date(v).toISOString();

// Staff may see both people on a row (RF11 limits the referrer, not staff).
// A code is disabled when staff disabled it, the referrer left, or the
// referrer's account is gone (referral_codes cascades with the user).
const ROW_SELECT = `
  SELECT r.id::int AS id, r.code, r.state, r.on_hold, r.hold_reason,
         r.reject_reason, r.source, r.plan, r.billing_interval,
         r.discount_cents, r.first_paid_cents, r.reward_cents,
         r.clawback_cents, r.expired_cents, r.created_at, r.converted_at,
         r.payout_due_at, r.paid_at, r.credit_expires_at, r.reversed_at,
         r.referrer_user_id, ru.email AS referrer_email,
         r.referee_user_id, ee.email AS referee_email,
         (rc.user_id IS NULL OR rc.disabled_at IS NOT NULL OR rc.left_at IS NOT NULL)
           AS code_disabled
    FROM referrals r
    LEFT JOIN users ru ON ru.id = r.referrer_user_id
    LEFT JOIN users ee ON ee.id = r.referee_user_id
    LEFT JOIN referral_codes rc ON rc.code = r.code`;

interface DbRow {
  id: number;
  code: string;
  state: string;
  on_hold: boolean;
  hold_reason: string | null;
  reject_reason: string | null;
  source: string;
  plan: string | null;
  billing_interval: string | null;
  discount_cents: number | null;
  first_paid_cents: number | null;
  reward_cents: number | null;
  clawback_cents: number;
  expired_cents: number;
  created_at: Date;
  converted_at: Date | null;
  payout_due_at: Date | null;
  paid_at: Date | null;
  credit_expires_at: Date | null;
  reversed_at: Date | null;
  referrer_user_id: number | null;
  referrer_email: string | null;
  referee_user_id: number | null;
  referee_email: string | null;
  code_disabled: boolean;
}

function toRow(r: DbRow, events: ReferralEventRow[]): ReferralRow {
  return {
    id: r.id,
    code: r.code,
    state: r.state,
    onHold: r.on_hold,
    holdReason: r.hold_reason,
    rejectReason: r.reject_reason,
    source: r.source,
    referrer: { id: r.referrer_user_id, email: r.referrer_email },
    referee: { id: r.referee_user_id, email: r.referee_email },
    codeDisabled: r.code_disabled,
    plan: r.plan,
    billingInterval: r.billing_interval,
    discountCents: r.discount_cents,
    firstPaidCents: r.first_paid_cents,
    rewardCents: r.reward_cents,
    clawbackCents: r.clawback_cents,
    expiredCents: r.expired_cents,
    createdAt: new Date(r.created_at).toISOString(),
    convertedAt: iso(r.converted_at),
    payoutDueAt: iso(r.payout_due_at),
    paidAt: iso(r.paid_at),
    creditExpiresAt: iso(r.credit_expires_at),
    reversedAt: iso(r.reversed_at),
    events,
  };
}

/** One page of referrals, newest first, each with its events oldest first. */
export async function listReferrals(
  filters: ReferralListFilters,
  limit: number,
  offset: number,
): Promise<{ rows: ReferralRow[]; total: number }> {
  const where = `WHERE ($1::text IS NULL OR r.state = $1)
                   AND ($2::boolean IS NOT TRUE OR r.on_hold)
                   AND ($3::text IS NULL OR r.code = $3)`;
  const args = [filters.state, filters.onHold, filters.code];
  const [page, count] = await Promise.all([
    pool.query<DbRow>(
      `${ROW_SELECT} ${where} ORDER BY r.created_at DESC, r.id DESC LIMIT $4 OFFSET $5`,
      [...args, limit, offset],
    ),
    pool.query<{ total: number }>(
      `SELECT COUNT(*)::int AS total FROM referrals r ${where}`,
      args,
    ),
  ]);
  const ids = page.rows.map((r) => r.id);
  const events = new Map<number, ReferralEventRow[]>();
  if (ids.length > 0) {
    const { rows } = await pool.query<{
      id: number;
      referral_id: number;
      from_state: string | null;
      to_state: string;
      actor_kind: "system" | "stripe" | "staff";
      actor_user_id: number | null;
      actor_email: string | null;
      reason: string | null;
      amount_cents: number | null;
      created_at: Date;
    }>(
      `SELECT e.id::int AS id, e.referral_id::int AS referral_id, e.from_state,
              e.to_state, e.actor_kind, e.actor_user_id, u.email AS actor_email,
              e.reason, e.amount_cents, e.created_at
         FROM referral_events e
         LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.referral_id = ANY($1::bigint[])
        ORDER BY e.created_at, e.id`,
      [ids],
    );
    for (const e of rows) {
      const list = events.get(e.referral_id) ?? [];
      list.push({
        id: e.id,
        fromState: e.from_state,
        toState: e.to_state,
        actorKind: e.actor_kind,
        actor:
          e.actor_kind === "staff"
            ? { id: e.actor_user_id, email: e.actor_email }
            : null,
        reason: e.reason,
        amountCents: e.amount_cents,
        at: new Date(e.created_at).toISOString(),
      });
      events.set(e.referral_id, list);
    }
  }
  return {
    rows: page.rows.map((r) => toRow(r, events.get(r.id) ?? [])),
    total: count.rows[0]?.total ?? 0,
  };
}

export type ReferralActionOutcome =
  | {
      ok: true;
      /** The referrer: whose credit or code changed, for the audit row. */
      targetUserId: number | null;
      /** One line for the audit row and the panel's notice. */
      message: string;
    }
  | { ok: false; status: 403 | 404 | 409 | 503; error: string };

const REFUSED_VERB: Record<
  Exclude<ReferralStaffAction, "disable_code">,
  string
> = {
  hold: "held",
  release: "released",
  reject: "rejected",
  reverse: "reversed",
};

const CHANGED =
  "This referral changed since the page loaded. Refresh and try again.";

/**
 * Apply one staff action to one referral. `getStripe` is only called for the
 * one action that needs Stripe (reversing a paid row), so every other action
 * works on a deployment whose Stripe key is missing.
 */
export async function applyReferralAction(input: {
  action: ReferralStaffAction;
  referralId: number;
  staffId: number;
  getStripe: () => Stripe | null;
}): Promise<ReferralActionOutcome> {
  const { action, referralId, staffId } = input;
  const actor = { kind: "staff", userId: staffId } as const;
  const { rows } = await pool.query<DbRow>(`${ROW_SELECT} WHERE r.id = $1`, [
    referralId,
  ]);
  const row = rows[0];
  if (!row) return { ok: false, status: 404, error: "No such referral." };
  // The rule the credit grant keeps (no staff action on your own balance): a
  // staff member who is the referrer could otherwise release their own hold.
  if (staffId === row.referrer_user_id || staffId === row.referee_user_id) {
    return {
      ok: false,
      status: 403,
      error: "You cannot change a referral you are part of.",
    };
  }
  const target = row.referrer_user_id;
  if (
    !referralActionAllowed(action, {
      state: row.state,
      onHold: row.on_hold,
      codeDisabled: row.code_disabled,
    })
  ) {
    return {
      ok: false,
      status: 409,
      error:
        action === "disable_code"
          ? `Code ${row.code} is already disabled.`
          : `This referral is ${row.state.replaceAll("_", " ")}${
              row.on_hold ? " and on hold" : ""
            }, so it cannot be ${REFUSED_VERB[action]}.`,
    };
  }

  switch (action) {
    case "hold":
    case "release": {
      const result = await inTransaction((client) =>
        setHold(
          client,
          referralId,
          action === "hold",
          action === "hold" ? "staff_hold" : "hold_released",
          actor,
        ),
      );
      if (result === "missing")
        return { ok: false, status: 404, error: "No such referral." };
      if (result !== "moved") return { ok: false, status: 409, error: CHANGED };
      return {
        ok: true,
        targetUserId: target,
        message:
          action === "hold"
            ? `Referral #${referralId} is on hold. It will not pay out until it is released.`
            : `Referral #${referralId} is released.`,
      };
    }
    case "reject": {
      if (!isReferralState(row.state)) {
        return { ok: false, status: 409, error: CHANGED };
      }
      const from = row.state;
      const result = await inTransaction((client) =>
        transition(client, referralId, {
          from,
          to: "rejected",
          actor,
          reason: "staff_rejected",
        }),
      );
      if (result !== "moved") return { ok: false, status: 409, error: CHANGED };
      return {
        ok: true,
        targetUserId: target,
        message: `Referral #${referralId} is rejected. No credit will be paid for it.`,
      };
    }
    case "reverse": {
      if (row.state === "pending_payout") {
        const result = await inTransaction((client) =>
          transition(client, referralId, {
            from: "pending_payout",
            to: "reversed",
            actor,
            reason: "staff_reversed",
          }),
        );
        if (result !== "moved")
          return { ok: false, status: 409, error: CHANGED };
        return {
          ok: true,
          targetUserId: target,
          message: `Referral #${referralId} is reversed. Its credit will not be paid.`,
        };
      }
      const stripe = input.getStripe();
      if (!stripe) {
        return {
          ok: false,
          status: 503,
          error:
            "Stripe is not configured, so paid credit cannot be taken back.",
        };
      }
      const clawed = await clawBackReferral(stripe, referralId, {
        actor,
        reason: "staff_reversed",
      });
      if (clawed === null) return { ok: false, status: 409, error: CHANGED };
      return {
        ok: true,
        targetUserId: target,
        message: `Referral #${referralId} is reversed. ${
          clawed > 0
            ? `$${(clawed / 100).toFixed(2)} of credit came off the referrer's balance.`
            : "No unspent credit was left to take back."
        }`,
      };
    }
    case "disable_code": {
      const { rows: done } = await pool.query<{ user_id: number }>(
        `UPDATE referral_codes
            SET disabled_at = now(), disabled_by = $2, disabled_reason = 'staff'
          WHERE code = $1 AND disabled_at IS NULL AND left_at IS NULL
          RETURNING user_id`,
        [row.code, staffId],
      );
      if (done.length === 0) return { ok: false, status: 409, error: CHANGED };
      return {
        ok: true,
        targetUserId: done[0].user_id,
        message: `Code ${row.code} is disabled. Links with it no longer work.`,
      };
    }
  }
}
