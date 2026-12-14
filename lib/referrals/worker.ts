/**
 * The referral pass: due payouts, expired credit, then the referral mail.
 * Every 15 minutes, which is far finer than the 30-day hold and the yearly
 * expiry need; it only sets how soon after the due time a credit lands.
 *
 * Nothing runs while the program is off (RF1) or Stripe is not configured,
 * and each step has its own catch, so a failing payout pass still lets the
 * mail go out.
 */
import { APP_NAME } from "@/lib/config/constants";
import { getStripe } from "@/lib/billing/stripe";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { logError } from "@/lib/logging/log";
import { isReferralProgramOn } from "@/lib/referrals/program";
import { runExpiryPass, runPayoutPass } from "@/lib/referrals/payout";
import { runReferralMailPass } from "@/lib/referrals/mailer";

export const REFERRAL_PASS_INTERVAL_MS = 15 * 60 * 1000;

export async function runReferralPass(): Promise<void> {
  if (!(await isReferralProgramOn())) return;
  const stripe = getStripe();
  if (!stripe) return;
  const steps: Array<[string, () => Promise<unknown>]> = [
    ["payout", () => runPayoutPass(stripe)],
    ["expiry", () => runExpiryPass(stripe)],
    ["mail", () => runReferralMailPass()],
  ];
  for (const [step, run] of steps) {
    try {
      await run();
    } catch (err) {
      logError("referrals", `the referral ${step} pass failed`, err);
    }
  }
}

const timer = globalSingleton("vulnradar.referral-pass.timer", () => ({
  current: null as NodeJS.Timeout | null,
}));

export function schedulePeriodicReferralPass(): NodeJS.Timeout {
  if (timer.current) clearInterval(timer.current);
  timer.current = setInterval(async () => {
    try {
      await runReferralPass();
    } catch (err) {
      console.error(`[${APP_NAME}] Referral pass failed:`, err);
    }
  }, REFERRAL_PASS_INTERVAL_MS);
  timer.current.unref?.();
  return timer.current;
}

export function stopPeriodicReferralPass(): void {
  if (timer.current) {
    clearInterval(timer.current);
    timer.current = null;
  }
}
