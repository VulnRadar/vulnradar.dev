// The 4.0 plan change, and the promise that came with it: nothing an account
// had under the old plans is taken away before
// BILLING_PLAN_CHANGES_EFFECTIVE_DATE, and the 60 days before that date are
// the notice (owner pricing spec, 2026-12-20, item 6).
//
// Client-safe: no database, no settings resolver. The server reads the date
// through getSetting and hands it to the functions here.

import type { PlanId, PlanLimits } from "./catalog";

/**
 * What each current plan's accounts had before 4.0, as they shipped in 3.9.
 * A plan that replaced two old ones gets the larger (Pro replaced Core and Pro
 * Supporter, so it gets Pro Supporter's), and Business replaced nothing. -1 is
 * the old "unlimited". scheduleMinIntervalHours restates the old frequency
 * gates: daily and slower on every plan, every 6 hours from Pro Supporter,
 * hourly on Elite.
 */
export const PRE_4_0_LIMITS: Readonly<Record<PlanId, PlanLimits | null>> = {
  free: {
    dailyScans: 25,
    apiKeys: 1,
    apiRequestsPerDay: 25,
    teams: 0,
    teamMembers: 0,
    webhooks: 1,
    scheduledScans: 3,
    bulkScanUrls: 5,
    crawlPages: 25,
    githubReviewTokensPerWindow: 0,
    aiTokensPerWindow: 80_000,
    browserbaseMinutesPerMonth: 30,
    concurrentScans: 1,
    scheduleMinIntervalHours: 24,
    verifiedDomains: -1,
    historyRetentionDays: -1,
  },
  pro: {
    dailyScans: 150,
    apiKeys: 10,
    apiRequestsPerDay: 5000,
    teams: 1,
    teamMembers: 3,
    webhooks: 5,
    scheduledScans: 10,
    bulkScanUrls: 25,
    crawlPages: 100,
    githubReviewTokensPerWindow: 1_000_000,
    aiTokensPerWindow: 2_000_000,
    browserbaseMinutesPerMonth: 150,
    concurrentScans: 3,
    scheduleMinIntervalHours: 6,
    verifiedDomains: -1,
    historyRetentionDays: -1,
  },
  team: {
    dailyScans: 500,
    apiKeys: -1,
    apiRequestsPerDay: 20_000,
    teams: 3,
    teamMembers: 10,
    webhooks: -1,
    scheduledScans: -1,
    bulkScanUrls: 100,
    crawlPages: 250,
    githubReviewTokensPerWindow: 5_000_000,
    aiTokensPerWindow: 8_000_000,
    browserbaseMinutesPerMonth: 400,
    concurrentScans: 5,
    scheduleMinIntervalHours: 1,
    verifiedDomains: -1,
    historyRetentionDays: -1,
  },
  business: null,
};

/**
 * True from the start of `date` (YYYY-MM-DD, UTC) on. Anything that is not
 * such a date reads as "not yet": the mistake that keeps a feature on is
 * cheaper than the one that deletes somebody's history early.
 */
export function planChangesInEffectOn(date: unknown, now: Date): boolean {
  if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return false;
  }
  const at = Date.parse(`${date}T00:00:00Z`);
  return Number.isFinite(at) && now.getTime() >= at;
}

/**
 * The limits an account on `plan` gets while the old plans still apply: each
 * field the more generous of the new limit and what the plan's accounts had
 * before 4.0. -1 (the old unlimited) wins over any number, and for the
 * schedule interval the shorter one is the more generous.
 */
export function withPre40Floor(plan: PlanId, limits: PlanLimits): PlanLimits {
  const before = PRE_4_0_LIMITS[plan];
  if (!before) return limits;
  const out = { ...limits };
  for (const field of Object.keys(limits) as (keyof PlanLimits)[]) {
    const now = limits[field];
    const old = before[field];
    if (field === "scheduleMinIntervalHours") out[field] = Math.min(now, old);
    else if (now === -1 || old === -1) out[field] = -1;
    else out[field] = Math.max(now, old);
  }
  return out;
}
