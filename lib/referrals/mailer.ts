/**
 * The referral program's mail and bell notices: a welcome with the discount
 * to the referee, a daily note to the referrer about sign-ups, and a notice
 * each time credit is earned or taken back.
 *
 * It sends nothing on its own schedule. runReferralMailPass() is armed by the
 * referral worker (lib/referrals/payout.ts), and reads what the ledger already
 * wrote: referral_events of the last week joined to the referral and the
 * account. Each message is claimed in lifecycle_emails before it is sent and
 * sent only when the claim returned a row, so two passes or two instances
 * never send one twice. A claim stays when the mail is held back on purpose
 * (a preference, an address) and is released when the send throws, so a relay
 * outage retries on the next pass, inside the window.
 *
 * Nothing here names the other side of a referral. The referrer is told
 * counts and amounts; the referee is told about their own discount.
 */
import pool from "@/lib/database/db";
import { getSetting, getSettings } from "@/lib/config/runtime-config";
import { ROUTES } from "@/lib/config/constants";
import {
  isEmailConfigured,
  referralCreditEarnedEmail,
  referralCreditReversedEmail,
  referralSignupsEmail,
  referralWelcomeEmail,
  sendEmail,
} from "@/lib/email/email";
import { getPaidPlans } from "@/lib/billing/catalog";
import { referralDiscountCents } from "@/lib/billing/referral-coupon";
import { createFormatters } from "@/lib/i18n/format";
import { resolveRecipientLocale } from "@/lib/i18n/recipient-locale";
import type { Locale } from "@/lib/i18n/config";
import { sendNotificationEmail } from "@/lib/notifications/notifications";
import { createUserNotification } from "@/lib/notifications/user-notifications";
import { CLAIM_SQL } from "@/lib/notifications/lifecycle-constants";
import { logError } from "@/lib/logging/log";
import { isReferralProgramOn, referralLedgerRuns } from "./program";

export const REFERRAL_MAIL_BATCH = 50;

/** Referral rewards are paid as USD customer balance, like every plan price. */
const CURRENCY = "usd";
const DAY_MS = 24 * 60 * 60 * 1000;

const RELEASE_SQL = `DELETE FROM lifecycle_emails
  WHERE user_id = $1 AND kind = $2 AND subject_key = $3`;

const CLAIMED = (userId: string, kind: string, key: string) =>
  `NOT EXISTS (SELECT 1 FROM lifecycle_emails le
      WHERE le.user_id = ${userId} AND le.kind = '${kind}' AND le.subject_key = ${key})`;

const REACHABLE = (alias: string) =>
  `${alias}.disabled_at IS NULL AND ${alias}.email_verified_at IS NOT NULL`;

/**
 * Referees whose sign-up is still waiting for a first payment and whose
 * address is confirmed: the rows checkout would discount (lib/referrals/
 * discount.ts). A referee who already paid, whose row was rejected or put on
 * hold, or whose window has passed is not told about a discount they cannot
 * use. The window, not a week, bounds it, so a referee who confirms their
 * address late is still welcomed while the discount lasts.
 */
export const WELCOME_SQL = `
  SELECT r.referee_user_id AS user_id, u.email, r.created_at
    FROM referrals r
    JOIN users u ON u.id = r.referee_user_id
   WHERE r.state = 'signed_up'
     AND NOT r.on_hold
     AND r.created_at > NOW() - make_interval(days => $2)
     AND ${REACHABLE("u")}
     AND ${CLAIMED("u.id", "referral_welcome", "'once'")}
   ORDER BY r.id
   LIMIT $1`;

/**
 * One row per referrer and finished UTC day: the day's sign-ups that were not
 * rejected. A day is mailed once it has ended, so the note counts all of it.
 * Counting the day in progress would claim the day's key on the first sign-up
 * and leave every later one that day unmentioned.
 */
export const SIGNUPS_SQL = `
  WITH days AS (
    SELECT r.referrer_user_id AS user_id, u.email,
           to_char(e.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS day,
           COUNT(*)::int AS signups
      FROM referral_events e
      JOIN referrals r ON r.id = e.referral_id
      JOIN users u ON u.id = r.referrer_user_id
     WHERE e.to_state = 'signed_up'
       AND e.created_at >= NOW() - INTERVAL '7 days'
       AND e.created_at < date_trunc('day', NOW() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
       AND r.state <> 'rejected'
       AND ${REACHABLE("u")}
     GROUP BY 1, 2, 3
  )
  SELECT d.user_id, d.email, d.day, d.signups
    FROM days d
   WHERE ${CLAIMED("d.user_id", "referral_signups", "d.day")}
   ORDER BY d.day, d.user_id
   LIMIT $1`;

export const EARNED_SQL = `
  SELECT r.id AS referral_id, r.referrer_user_id AS user_id, u.email,
         r.reward_cents, r.credit_expires_at,
         u.stripe_subscription_id IS NULL AS unsubscribed
    FROM referral_events e
    JOIN referrals r ON r.id = e.referral_id
    JOIN users u ON u.id = r.referrer_user_id
   WHERE e.from_state = 'pending_payout'
     AND e.to_state = 'paid'
     AND e.created_at >= NOW() - INTERVAL '7 days'
     AND COALESCE(r.reward_cents, 0) > 0
     AND ${REACHABLE("u")}
     AND ${CLAIMED("u.id", "referral_earned", "r.id::text")}
   ORDER BY e.id
   LIMIT $1`;

/**
 * Only a move out of paid: a reversal before payout took back credit the
 * referrer was never told about, and nothing was removed from their account.
 * An amount of zero (all of it already spent) removed nothing either.
 */
export const REVERSED_SQL = `
  SELECT r.id AS referral_id, r.referrer_user_id AS user_id, u.email,
         COALESCE(e.amount_cents, r.clawback_cents, 0) AS amount_cents,
         e.reason
    FROM referral_events e
    JOIN referrals r ON r.id = e.referral_id
    JOIN users u ON u.id = r.referrer_user_id
   WHERE e.from_state = 'paid' AND e.to_state = 'reversed'
     AND e.created_at >= NOW() - INTERVAL '7 days'
     AND COALESCE(e.amount_cents, r.clawback_cents, 0) > 0
     AND ${REACHABLE("u")}
     AND ${CLAIMED("u.id", "referral_reversed", "r.id::text")}
   ORDER BY e.id
   LIMIT $1`;

interface WelcomeRow {
  user_id: number;
  email: string;
  created_at: Date | string;
}
interface SignupsRow {
  user_id: number;
  email: string;
  day: string;
  signups: number;
}
interface EarnedRow {
  referral_id: number | string;
  user_id: number;
  email: string;
  reward_cents: number;
  credit_expires_at: Date | string | null;
  unsubscribed: boolean;
}
interface ReversedRow {
  referral_id: number | string;
  user_id: number;
  email: string;
  amount_cents: number;
  reason: string | null;
}

export interface ReferralMailStats {
  candidates: number;
  sent: number;
  /** Claimed, then held back by the preference or the address. Not retried. */
  held: number;
  errors: number;
}

async function claimAndSend(
  stats: ReferralMailStats,
  userId: number,
  kind: string,
  subjectKey: string,
  send: () => Promise<boolean>,
): Promise<void> {
  let owned = false;
  try {
    const claimed = await pool.query(CLAIM_SQL, [userId, kind, subjectKey]);
    // Another pass or another instance took it first.
    if (claimed.rows.length === 0) return;
    owned = true;
    if (await send()) stats.sent++;
    else stats.held++;
  } catch (err) {
    stats.errors++;
    logError("referral-mail", "could not send a referral message", err, {
      userId,
      kind,
    });
    if (owned) {
      await pool.query(RELEASE_SQL, [userId, kind, subjectKey]).catch((e) =>
        logError("referral-mail", "could not release a failed claim", e, {
          userId,
          kind,
        }),
      );
    }
  }
}

/** The bell is not an email preference, and a failed notice never costs the mail. */
async function notify(
  input: Parameters<typeof createUserNotification>[0],
): Promise<void> {
  try {
    await createUserNotification(input);
  } catch (err) {
    logError("referral-mail", "could not add the bell notification", err, {
      userId: input.userId,
    });
  }
}

function money(locale: Locale, cents: number): string {
  return (
    createFormatters(locale).number(cents / 100, {
      style: "currency",
      currency: CURRENCY.toUpperCase(),
    }) ?? `${(cents / 100).toFixed(2)} ${CURRENCY.toUpperCase()}`
  );
}

const REVERSED_WHY = {
  refunded: "because the payment that earned it was refunded",
  disputed: "because the payment that earned it was disputed",
  staff: "after our team reviewed the referral",
} as const;

/** One pass, at most REFERRAL_MAIL_BATCH claims of each kind. */
export async function runReferralMailPass(): Promise<ReferralMailStats> {
  const stats: ReferralMailStats = {
    candidates: 0,
    sent: 0,
    held: 0,
    errors: 0,
  };
  // Checked before any claim: turning mail on later must not find messages
  // already marked as sent.
  if (!(await referralLedgerRuns()) || !isEmailConfigured()) return stats;
  const entryOpen = await isReferralProgramOn();

  const settings = await getSettings([
    "REFERRAL_DISCOUNT_PERCENT",
    "REFERRAL_DISCOUNT_WINDOW_DAYS",
    "REFERRAL_HOLD_DAYS",
  ]);
  const billingUrl = `${ROUTES.PROFILE}?tab=billing`;

  const [example] = getPaidPlans();
  const discountCents = referralDiscountCents(
    example,
    settings.REFERRAL_DISCOUNT_PERCENT,
  );
  // A discount of nothing is not worth a welcome, and checkout gives none.
  // The welcome and the sign-up note are entry mail: they stop with the
  // program, while the earned and reversed mail below follows the ledger.
  const welcome =
    entryOpen && discountCents > 0
      ? await pool.query<WelcomeRow>(WELCOME_SQL, [
          REFERRAL_MAIL_BATCH,
          settings.REFERRAL_DISCOUNT_WINDOW_DAYS,
        ])
      : { rows: [] as WelcomeRow[] };
  stats.candidates += welcome.rows.length;
  for (const row of welcome.rows) {
    await claimAndSend(
      stats,
      row.user_id,
      "referral_welcome",
      "once",
      async () => {
        const locale = await resolveRecipientLocale({ userId: row.user_id });
        await sendEmail({
          to: row.email,
          ...(await referralWelcomeEmail(locale, {
            planName: example.name,
            discountCents,
            currency: CURRENCY,
            percent: settings.REFERRAL_DISCOUNT_PERCENT,
            until: new Date(
              new Date(row.created_at).getTime() +
                settings.REFERRAL_DISCOUNT_WINDOW_DAYS * DAY_MS,
            ),
          })),
        });
        return true;
      },
    );
  }

  // The sign-up note is optional mail: the deployment switch and the
  // email_referrals preference both govern it, unlike the billing mail below.
  if (entryOpen && (await getSetting("FEATURE_EMAIL_NOTIFICATIONS"))) {
    const signups = await pool.query<SignupsRow>(SIGNUPS_SQL, [
      REFERRAL_MAIL_BATCH,
    ]);
    stats.candidates += signups.rows.length;
    for (const row of signups.rows) {
      await claimAndSend(
        stats,
        row.user_id,
        "referral_signups",
        row.day,
        async () =>
          sendNotificationEmail({
            userId: row.user_id,
            userEmail: row.email,
            type: "referrals",
            emailContent: await referralSignupsEmail(
              await resolveRecipientLocale({ userId: row.user_id }),
              {
                count: row.signups,
                day: new Date(`${row.day}T00:00:00Z`),
                holdDays: settings.REFERRAL_HOLD_DAYS,
              },
            ),
          }),
      );
    }
  }

  // Earned before reversed, so a credit earned and taken back between two
  // passes reads in the order it happened.
  const earned = await pool.query<EarnedRow>(EARNED_SQL, [REFERRAL_MAIL_BATCH]);
  stats.candidates += earned.rows.length;
  for (const row of earned.rows) {
    await claimAndSend(
      stats,
      row.user_id,
      "referral_earned",
      String(row.referral_id),
      async () => {
        const locale = await resolveRecipientLocale({ userId: row.user_id });
        await sendEmail({
          to: row.email,
          ...(await referralCreditEarnedEmail(locale, {
            amountCents: row.reward_cents,
            currency: CURRENCY,
            // A subscriber has the credit applied to the next invoice; a
            // referrer with none (free or on a gift, RF6) has a date to watch.
            expiresAt: row.unsubscribed ? row.credit_expires_at : null,
          })),
        });
        await notify({
          userId: row.user_id,
          type: "referral_credit",
          title: "You earned referral credit",
          message: `${money("en", row.reward_cents)} of credit is on your account and comes off your next subscription invoice.`,
          key: "referralEarned",
          params: { amount: money(locale, row.reward_cents) },
          actionLabel: "Billing",
          actionUrl: billingUrl,
          relatedType: "referral",
          relatedId: Number(row.referral_id),
        });
        return true;
      },
    );
  }

  const reversed = await pool.query<ReversedRow>(REVERSED_SQL, [
    REFERRAL_MAIL_BATCH,
  ]);
  stats.candidates += reversed.rows.length;
  for (const row of reversed.rows) {
    await claimAndSend(
      stats,
      row.user_id,
      "referral_reversed",
      String(row.referral_id),
      async () => {
        const locale = await resolveRecipientLocale({ userId: row.user_id });
        const reason = /dispute/i.test(row.reason ?? "")
          ? "disputed"
          : row.reason === "staff_reversed"
            ? "staff"
            : "refunded";
        await sendEmail({
          to: row.email,
          ...(await referralCreditReversedEmail(locale, {
            amountCents: row.amount_cents,
            currency: CURRENCY,
            reason,
          })),
        });
        await notify({
          userId: row.user_id,
          type: "referral_credit",
          title: "Referral credit removed",
          message: `${money("en", row.amount_cents)} of referral credit was removed ${REVERSED_WHY[reason]}.`,
          key: "referralReversed",
          params: { amount: money(locale, row.amount_cents), reason },
          actionLabel: "Billing",
          actionUrl: billingUrl,
          relatedType: "referral",
          relatedId: Number(row.referral_id),
        });
        return true;
      },
    );
  }

  return stats;
}
