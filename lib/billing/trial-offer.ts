import pool from "@/lib/database/db";
import { BILLING_ENABLED } from "@/lib/config/constants";
import { getSetting, getSettings } from "@/lib/config/runtime-config";
import { PRODUCTS, getPlanById } from "@/lib/billing/catalog";
import { checkTrialEligibility } from "@/lib/billing/trial-eligibility";

/**
 * What the trial screens (pricing, checkout, the dashboard notice) ask the
 * server. The days and the reminder window are admin settings and eligibility
 * is decided by checkTrialEligibility, so none of it is computed in the
 * browser: the client only ever receives the answer.
 */

export interface TrialOffer {
  days: number;
}

/**
 * The trial a visitor can be offered, or null for nothing to say. A signed-out
 * visitor is shown the offer whenever the program is on, because who they are
 * is not known yet and the server decides again at checkout. A member who is
 * not eligible (already trialled, has paid before, gifted, staff) gets null,
 * which is the normal Subscribe flow with no trial copy, and so does an
 * admin impersonating them, who could not start one either.
 */
export async function trialOfferFor(
  userId: number | null,
  impersonatedBy?: number,
): Promise<TrialOffer | null> {
  if (!BILLING_ENABLED) return null;
  const s = await getSettings(["BILLING_ENABLED", "TRIALS_ENABLED"]);
  if (!s.BILLING_ENABLED || !s.TRIALS_ENABLED) return null;
  if (userId !== null) {
    const eligibility = await checkTrialEligibility({
      userId,
      impersonatedBy,
    });
    if (!eligibility.ok) return null;
  }
  return { days: await getSetting("TRIAL_DAYS") };
}

export interface TrialNotice {
  planName: string;
  endsAt: string;
  amountCents: number;
  interval: "month" | "year";
}

/**
 * The trial that is about to charge: a trialing claim ending within
 * TRIAL_REMINDER_HOURS. A cancelled trial is not 'trialing' any more, so it
 * never shows a notice about a charge that is not coming. It keeps answering
 * while TRIALS_ENABLED is off, because switching the program off must not hide
 * a charge that was already promised.
 */
export async function trialNoticeFor(
  userId: number,
): Promise<TrialNotice | null> {
  if (!BILLING_ENABLED) return null;
  const s = await getSettings(["BILLING_ENABLED"]);
  if (!s.BILLING_ENABLED) return null;
  const reminderHours = await getSetting("TRIAL_REMINDER_HOURS");
  const { rows } = await pool.query<{
    plan: string;
    billing_interval: string;
    trial_end: Date;
  }>(
    `SELECT plan, billing_interval, trial_end
       FROM trial_claims
      WHERE user_id = $1
        AND state = 'trialing'
        AND trial_end > NOW()
        AND trial_end <= NOW() + make_interval(hours => $2::int)
      ORDER BY id DESC
      LIMIT 1`,
    [userId, reminderHours],
  );
  const row = rows[0];
  if (!row) return null;
  const interval = row.billing_interval.startsWith("y") ? "year" : "month";
  const product = PRODUCTS.find(
    (p) => p.planId === row.plan && p.interval === interval,
  );
  const plan = getPlanById(row.plan);
  if (!product || !plan) return null;
  return {
    // "Pro", the way the pricing columns and the checkout summary say it.
    planName: plan.name.replace(" Supporter", ""),
    endsAt: new Date(row.trial_end).toISOString(),
    amountCents: product.priceInCents,
    interval,
  };
}
