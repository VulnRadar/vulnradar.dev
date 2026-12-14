/**
 * The reminder before a free trial charges: a mail and a bell notice
 * TRIAL_REMINDER_HOURS before the trial ends, once per trial subscription.
 *
 * Every 15 minutes. The trial's own row (trial_claims, state trialing, not
 * canceled) decides who is due, and Stripe is asked again before anything is
 * sent, so a trial canceled since the last webhook is never told it will be
 * charged. Each reminder is claimed in lifecycle_emails before it is sent and
 * sent only when the claim returned a row, so two passes or two instances
 * never send one twice; a claim whose mail failed is released and retried on
 * the next pass.
 *
 * It runs while billing is on, whatever TRIALS_ENABLED says: that switch stops
 * new trials, and a trial already running was promised this reminder (TR5).
 * With trials never switched on there is no trialing row and a pass is one
 * empty query.
 */
import type Stripe from "stripe";
import pool from "@/lib/database/db";
import { APP_NAME, BILLING_ENABLED, ROUTES } from "@/lib/config/constants";
import { getSettings } from "@/lib/config/runtime-config";
import { getStripe } from "@/lib/billing/stripe";
import { isMissingStripeResource } from "@/lib/billing/stripe-errors";
import { getPlanById, shortPlanName } from "@/lib/billing/catalog";
import { resolvePlanFromStripeSubscription } from "@/lib/billing/stripe-catalog";
import { sendEmail, trialEndingEmail } from "@/lib/email/email";
import { createFormatters } from "@/lib/i18n/format";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import type { Locale } from "@/lib/i18n/config";
import { createUserNotification } from "@/lib/notifications/user-notifications";
import { CLAIM_SQL } from "@/lib/notifications/lifecycle-constants";
import { emitAuditEvent } from "@/lib/audit/record";
import { logError } from "@/lib/logging/log";
import { globalSingleton } from "@/lib/runtime/global-singleton";

export const TRIAL_REMINDER_INTERVAL_MS = 15 * 60 * 1000;
export const TRIAL_REMINDER_BATCH = 50;

const KIND = "trial_ending";

/** Trials ending inside the window that nobody has claimed a reminder for. */
export const DUE_SQL = `
  SELECT c.id, c.user_id, c.plan, c.stripe_subscription_id, u.email
    FROM trial_claims c
    JOIN users u ON u.id = c.user_id
   WHERE c.state = 'trialing'
     AND c.reminded_at IS NULL
     AND c.stripe_subscription_id IS NOT NULL
     AND c.trial_end > NOW()
     AND c.trial_end <= NOW() + make_interval(hours => $1)
     AND NOT EXISTS (SELECT 1 FROM lifecycle_emails le
          WHERE le.user_id = c.user_id AND le.kind = '${KIND}'
            AND le.subject_key = c.stripe_subscription_id)
   ORDER BY c.trial_end, c.id
   LIMIT $2`;

const RELEASE_SQL = `DELETE FROM lifecycle_emails
  WHERE user_id = $1 AND kind = '${KIND}' AND subject_key = $2`;

const REMINDED_SQL = `UPDATE trial_claims
    SET reminded_at = NOW(), updated_at = NOW()
  WHERE id = $1 AND reminded_at IS NULL`;

interface DueRow {
  id: number | string;
  user_id: number;
  plan: string;
  stripe_subscription_id: string;
  email: string;
}

export interface TrialReminderStats {
  candidates: number;
  sent: number;
  /** Stripe no longer has it trialing to the end: canceled, converted, gone. */
  skipped: number;
  errors: number;
}

function cardLast4(
  method: string | Stripe.PaymentMethod | null | undefined,
): string | null {
  return method && typeof method === "object"
    ? (method.card?.last4 ?? null)
    : null;
}

/** The charge date and amount as the bell shows them in `locale`. */
function noticeWords(
  locale: Locale,
  trialEnd: Date,
  cents: number,
  currency: string,
): { date: string; amount: string } {
  const f = createFormatters(locale, { timeZone: "UTC" });
  return {
    date: f.date(trialEnd) ?? trialEnd.toISOString().slice(0, 10),
    amount:
      f.number(cents / 100, {
        style: "currency",
        currency: currency.toUpperCase(),
      }) ?? `${(cents / 100).toFixed(2)} ${currency.toUpperCase()}`,
  };
}

async function remind(
  stripe: Stripe,
  row: DueRow,
  stats: TrialReminderStats,
): Promise<void> {
  let sub: Stripe.Subscription;
  try {
    sub = await stripe.subscriptions.retrieve(row.stripe_subscription_id, {
      expand: ["default_payment_method", "items.data.price.product"],
    });
  } catch (err) {
    if (!isMissingStripeResource(err)) throw err;
    stats.skipped++;
    return;
  }
  if (
    sub.status !== "trialing" ||
    sub.cancel_at_period_end ||
    !sub.trial_end ||
    !sub.trial_start
  ) {
    stats.skipped++;
    return;
  }

  const planId =
    (await resolvePlanFromStripeSubscription(stripe, sub)) || row.plan;
  const planName = shortPlanName(getPlanById(planId)?.name ?? planId);

  // Everything from the claim to the send is inside the try below, so a
  // failure there releases the claim rather than stranding it.
  const claimed = await pool.query(CLAIM_SQL, [row.user_id, KIND, sub.id]);
  // Another pass or another instance took it first.
  if (claimed.rows.length === 0) return;
  const trialEnd = new Date(sub.trial_end * 1000);
  let locale: Locale = "en";
  let charge = { cents: 0, currency: "usd" };
  try {
    // The invoice Stripe will raise at the end of the trial: the plan as it
    // is now (a switch during the trial included) with any discount off.
    const next = await stripe.invoices.createPreview({ subscription: sub.id });
    const discountCents = (next.total_discount_amounts ?? []).reduce(
      (sum, d) => sum + d.amount,
      0,
    );
    charge = { cents: next.amount_due, currency: next.currency };
    locale = await resolveRecipientLocale({ userId: row.user_id });
    await sendEmail({
      to: row.email,
      ...(await trialEndingEmail(locale, {
        planName,
        days: Math.round((sub.trial_end - sub.trial_start) / 86_400),
        trialEnd,
        amountCents: next.amount_due,
        currency: next.currency,
        interval: sub.items.data[0]?.price?.recurring?.interval ?? "month",
        cardLast4: cardLast4(sub.default_payment_method),
        discountCents,
      })),
    });
  } catch (err) {
    await pool.query(RELEASE_SQL, [row.user_id, sub.id]).catch((e) =>
      logError("trials", "could not release a failed reminder claim", e, {
        userId: row.user_id,
      }),
    );
    throw err;
  }
  stats.sent++;

  // The mail is out and the claim stays, so nothing below may undo it.
  const own = noticeWords(locale, trialEnd, charge.cents, charge.currency);
  const en = noticeWords("en", trialEnd, charge.cents, charge.currency);
  try {
    await createUserNotification({
      userId: row.user_id,
      type: "trial_ending",
      title: `Your ${planName} trial ends soon`,
      message: `On ${en.date} your card is charged ${en.amount} unless you cancel before then.`,
      key: "trialEnding",
      params: { plan: planName, ...own },
      actionLabel: "Review or cancel",
      actionUrl: `${ROUTES.PROFILE}?tab=billing&cancel=1`,
      relatedType: "trial",
      relatedId: Number(row.id),
    });
  } catch (err) {
    logError("trials", "could not add the trial reminder notice", err, {
      userId: row.user_id,
    });
  }
  try {
    await pool.query(REMINDED_SQL, [row.id]);
  } catch (err) {
    logError("trials", "could not mark a trial reminded", err, {
      claimId: Number(row.id),
    });
  }
  emitAuditEvent({
    event: "billing.trial_reminded",
    actorLabel: "trials",
    targetUserId: row.user_id,
    metadata: { claimId: Number(row.id), plan: planId },
  });
}

/** One pass, at most TRIAL_REMINDER_BATCH reminders. */
export async function runTrialReminderPass(
  stripe: Stripe | null = getStripe(),
): Promise<TrialReminderStats> {
  const stats: TrialReminderStats = {
    candidates: 0,
    sent: 0,
    skipped: 0,
    errors: 0,
  };
  if (!BILLING_ENABLED || !stripe) return stats;
  const s = await getSettings(["BILLING_ENABLED", "TRIAL_REMINDER_HOURS"]);
  if (!s.BILLING_ENABLED) return stats;

  const due = await pool.query<DueRow>(DUE_SQL, [
    s.TRIAL_REMINDER_HOURS,
    TRIAL_REMINDER_BATCH,
  ]);
  stats.candidates = due.rows.length;
  for (const row of due.rows) {
    try {
      await remind(stripe, row, stats);
    } catch (err) {
      stats.errors++;
      logError("trials", "could not send a trial reminder", err, {
        claimId: Number(row.id),
      });
    }
  }
  return stats;
}

const timer = globalSingleton("vulnradar.trial-reminders.timer", () => ({
  current: null as NodeJS.Timeout | null,
}));

export function schedulePeriodicTrialReminders(): NodeJS.Timeout {
  if (timer.current) clearInterval(timer.current);
  timer.current = setInterval(async () => {
    try {
      await runTrialReminderPass();
    } catch (err) {
      console.error(`[${APP_NAME}] Trial reminder pass failed:`, err);
    }
  }, TRIAL_REMINDER_INTERVAL_MS);
  timer.current.unref?.();
  return timer.current;
}

export function stopPeriodicTrialReminders(): void {
  if (timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }
}
