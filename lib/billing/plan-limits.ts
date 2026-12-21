// Per-resource plan limits (API keys, webhooks, scheduled scans, teams,
// team members) — distinct from the daily scan quota check in
// lib/rate-limiting/daily-limits.ts, but following the same rules: billing
// disabled means unlimited; a staff role with no higher paid or gifted plan
// gets the Pro plan's limits (not unlimited); otherwise the caller's
// real plan decides.
//
// The actual numbers live in the admin settings registry (lib/config/
// registry.ts, "Billing" group), not in lib/billing/catalog.ts's PLANS
// array. catalog.ts keeps its own copy for Stripe product descriptions and
// pricing-page marketing copy; this resolver is what every route enforces
// against, so an admin edit in /admin takes effect here within the 30s
// resolver cache TTL, no deploy needed.

import { getUserPlan } from "@/lib/rate-limiting/daily-limits";
import { getSetting, getSettings } from "@/lib/config/runtime-config";
import type { SettingKey } from "@/lib/config/registry";
import {
  FEATURE_MIN_PLAN,
  PLANS,
  getPlanById,
  normalizePlanId,
  type PlanFeature,
  type PlanId,
  type PlanLimits,
} from "./catalog";
import { planChangesInEffectOn, withPre40Floor } from "./plan-transition";

const PLAN_LIMIT_KEYS: Record<PlanId, Record<keyof PlanLimits, SettingKey>> = {
  free: {
    dailyScans: "BILLING_FREE_LIMIT",
    apiKeys: "BILLING_FREE_API_KEYS",
    apiRequestsPerDay: "BILLING_FREE_API_REQUESTS_PER_DAY",
    teams: "BILLING_FREE_TEAMS",
    teamMembers: "BILLING_FREE_TEAM_MEMBERS",
    webhooks: "BILLING_FREE_WEBHOOKS",
    scheduledScans: "BILLING_FREE_SCHEDULED_SCANS",
    bulkScanUrls: "BILLING_FREE_BULK_SCAN_URLS",
    crawlPages: "BILLING_FREE_CRAWL_PAGES",
    githubReviewTokensPerWindow: "BILLING_FREE_GITHUB_REVIEW_TOKENS_PER_WINDOW",
    aiTokensPerWindow: "BILLING_FREE_AI_TOKENS_PER_WINDOW",
    browserbaseMinutesPerMonth: "BILLING_FREE_BROWSERBASE_MINUTES_PER_MONTH",
    concurrentScans: "BILLING_FREE_CONCURRENT_SCANS",
    scheduleMinIntervalHours: "BILLING_FREE_SCHEDULE_MIN_INTERVAL_HOURS",
    verifiedDomains: "BILLING_FREE_VERIFIED_DOMAINS",
    historyRetentionDays: "BILLING_FREE_RETENTION",
  },
  pro: {
    dailyScans: "BILLING_PRO_LIMIT",
    apiKeys: "BILLING_PRO_API_KEYS",
    apiRequestsPerDay: "BILLING_PRO_API_REQUESTS_PER_DAY",
    teams: "BILLING_PRO_TEAMS",
    teamMembers: "BILLING_PRO_TEAM_MEMBERS",
    webhooks: "BILLING_PRO_WEBHOOKS",
    scheduledScans: "BILLING_PRO_SCHEDULED_SCANS",
    bulkScanUrls: "BILLING_PRO_BULK_SCAN_URLS",
    crawlPages: "BILLING_PRO_CRAWL_PAGES",
    githubReviewTokensPerWindow: "BILLING_PRO_GITHUB_REVIEW_TOKENS_PER_WINDOW",
    aiTokensPerWindow: "BILLING_PRO_AI_TOKENS_PER_WINDOW",
    browserbaseMinutesPerMonth: "BILLING_PRO_BROWSERBASE_MINUTES_PER_MONTH",
    concurrentScans: "BILLING_PRO_CONCURRENT_SCANS",
    scheduleMinIntervalHours: "BILLING_PRO_SCHEDULE_MIN_INTERVAL_HOURS",
    verifiedDomains: "BILLING_PRO_VERIFIED_DOMAINS",
    historyRetentionDays: "BILLING_PRO_RETENTION",
  },
  team: {
    dailyScans: "BILLING_TEAM_LIMIT",
    apiKeys: "BILLING_TEAM_API_KEYS",
    apiRequestsPerDay: "BILLING_TEAM_API_REQUESTS_PER_DAY",
    teams: "BILLING_TEAM_TEAMS",
    teamMembers: "BILLING_TEAM_TEAM_MEMBERS",
    webhooks: "BILLING_TEAM_WEBHOOKS",
    scheduledScans: "BILLING_TEAM_SCHEDULED_SCANS",
    bulkScanUrls: "BILLING_TEAM_BULK_SCAN_URLS",
    crawlPages: "BILLING_TEAM_CRAWL_PAGES",
    githubReviewTokensPerWindow: "BILLING_TEAM_GITHUB_REVIEW_TOKENS_PER_WINDOW",
    aiTokensPerWindow: "BILLING_TEAM_AI_TOKENS_PER_WINDOW",
    browserbaseMinutesPerMonth: "BILLING_TEAM_BROWSERBASE_MINUTES_PER_MONTH",
    concurrentScans: "BILLING_TEAM_CONCURRENT_SCANS",
    scheduleMinIntervalHours: "BILLING_TEAM_SCHEDULE_MIN_INTERVAL_HOURS",
    verifiedDomains: "BILLING_TEAM_VERIFIED_DOMAINS",
    historyRetentionDays: "BILLING_TEAM_RETENTION",
  },
  business: {
    dailyScans: "BILLING_BUSINESS_LIMIT",
    apiKeys: "BILLING_BUSINESS_API_KEYS",
    apiRequestsPerDay: "BILLING_BUSINESS_API_REQUESTS_PER_DAY",
    teams: "BILLING_BUSINESS_TEAMS",
    teamMembers: "BILLING_BUSINESS_TEAM_MEMBERS",
    webhooks: "BILLING_BUSINESS_WEBHOOKS",
    scheduledScans: "BILLING_BUSINESS_SCHEDULED_SCANS",
    bulkScanUrls: "BILLING_BUSINESS_BULK_SCAN_URLS",
    crawlPages: "BILLING_BUSINESS_CRAWL_PAGES",
    githubReviewTokensPerWindow:
      "BILLING_BUSINESS_GITHUB_REVIEW_TOKENS_PER_WINDOW",
    aiTokensPerWindow: "BILLING_BUSINESS_AI_TOKENS_PER_WINDOW",
    browserbaseMinutesPerMonth:
      "BILLING_BUSINESS_BROWSERBASE_MINUTES_PER_MONTH",
    concurrentScans: "BILLING_BUSINESS_CONCURRENT_SCANS",
    scheduleMinIntervalHours: "BILLING_BUSINESS_SCHEDULE_MIN_INTERVAL_HOURS",
    verifiedDomains: "BILLING_BUSINESS_VERIFIED_DOMAINS",
    historyRetentionDays: "BILLING_BUSINESS_RETENTION",
  },
};

/** Read every limit a plan has from one resolved settings map. */
function limitsFrom(
  keys: Record<keyof PlanLimits, SettingKey>,
  resolved: Record<string, unknown>,
  fallback?: PlanLimits,
): PlanLimits {
  const out = {} as PlanLimits;
  for (const field of Object.keys(keys) as (keyof PlanLimits)[]) {
    // typeof, not Number(): Number(null) and Number("") are both 0, and 0 is
    // the "this tier does not get the feature at all" sentinel, so coercing
    // would turn a setting that failed to resolve into a withheld feature.
    const value = resolved[keys[field]];
    out[field] =
      typeof value === "number" && Number.isFinite(value)
        ? value
        : (fallback?.[field] ?? Number(value));
  }
  return out;
}

/**
 * Whether the 4.0 plan changes apply yet (BILLING_PLAN_CHANGES_EFFECTIVE_DATE).
 * Before that date every account keeps what its old plan included: see
 * lib/billing/plan-transition.ts.
 */
export async function planChangesInEffect(
  now: Date = new Date(),
): Promise<boolean> {
  return planChangesInEffectOn(
    await getSetting("BILLING_PLAN_CHANGES_EFFECTIVE_DATE"),
    now,
  );
}

/**
 * Null means billing is disabled entirely (unlimited). The "staff" plan tag
 * is NOT null here: it resolves to the Pro plan's real PlanLimits, the same
 * substitution getDailyLimit (lib/rate-limiting/daily-limits.ts) makes for the
 * daily scan cap. A staff account with a higher paid or gifted plan never
 * carries that tag.
 */
export async function getUserPlanLimits(
  userId: number,
): Promise<PlanLimits | null> {
  const billingEnabled = await getSetting("BILLING_ENABLED");
  if (!billingEnabled) return null;
  return getPlanLimitsForPlan(await getUserPlan(userId));
}

/**
 * The limits half of getUserPlanLimits, for a plan the caller has already
 * resolved. GET /api/v3/auth/me runs on every page load and already reads
 * both the users row and the gifted_subscriptions row it would take to
 * resolve the plan; going through getUserPlanLimits made it read both a
 * second time purely to arrive at the same answer.
 *
 * Returns null when billing is disabled, the same convention
 * getUserPlanLimits uses, so a caller can treat the two identically. Before
 * the plan-changes date each field is the more generous of the plan's limit
 * and what its accounts had before 4.0.
 */
export async function getPlanLimitsForPlan(
  plan: Awaited<ReturnType<typeof getUserPlan>>,
): Promise<PlanLimits | null> {
  const billingEnabled = await getSetting("BILLING_ENABLED");
  if (!billingEnabled) return null;

  // The staff tag means the Pro plan's limits, not unlimited -- substitute
  // the real plan id and resolve it like a real account. getUserPlan casts
  // the raw column with no validation, so a stale or removed plan id can reach
  // here: it fails closed to the free plan.
  const effectivePlan = (
    plan === "staff" ? "pro" : normalizePlanId(plan)
  ) as PlanId;
  const planId: PlanId = PLAN_LIMIT_KEYS[effectivePlan]
    ? effectivePlan
    : "free";
  const keys = PLAN_LIMIT_KEYS[planId];
  const limits = limitsFrom(keys, await getSettings(Object.values(keys)));

  return (await planChangesInEffect())
    ? limits
    : withPre40Floor(planId, limits);
}

/** Every plan's limits, keyed by plan id. What the pricing table advertises. */
export type AllPlanLimits = Record<PlanId, PlanLimits>;

/**
 * Resolve every plan's limits in one settings read, for the surfaces that
 * advertise them rather than enforce them (the pricing comparison table, the
 * upgrade modal, the checkout summary). Reading the same settings enforcement
 * reads is what keeps an admin edit from desynchronising the two
 * (AUDIT-011#drift-10).
 *
 * Unlike getPlanLimitsForPlan this does NOT collapse to null when billing is
 * disabled, and it never applies the pre-4.0 floor: a plan comparison states
 * each plan's own numbers. A setting that fails to resolve falls back to the
 * shipped catalog value rather than rendering NaN.
 */
export async function getAllPlanLimits(): Promise<AllPlanLimits> {
  const everyKey = Object.values(PLAN_LIMIT_KEYS).flatMap(
    (keys) => Object.values(keys) as SettingKey[],
  );
  const resolved = await getSettings(everyKey);
  const out = {} as AllPlanLimits;
  for (const plan of PLANS) {
    out[plan.id] = limitsFrom(PLAN_LIMIT_KEYS[plan.id], resolved, plan.limits);
  }
  return out;
}

/** -1 means unlimited, 0 means the plan does not include this at all. No plan
 *  ships -1 any more, but the pre-4.0 floor can still produce it. */
export function withinPlanLimit(current: number, limit: number): boolean {
  if (limit === -1) return true;
  return current < limit;
}

/** Copy for the 0-and-N cases, shared so the wording doesn't drift per route. */
export function planLimitMessage(resource: string, limit: number): string {
  if (limit === 0) {
    return `${resource} are not available on your plan. Upgrade to use this.`;
  }
  return `Your plan allows up to ${limit} ${resource}. Upgrade for more.`;
}

/** Index into PLANS (free=0 .. business=highest), after mapping a pre-4.0 id.
 *  Unknown plan ids rank below every real plan. Exported for
 *  lib/billing/staff-plan.ts, which needs a raw rank comparison. */
export function planRank(planId: string): number {
  const id = normalizePlanId(planId);
  return PLANS.findIndex((p) => p.id === id);
}

/** True if `planId` is at or above `minPlan` in the plan hierarchy declared
 *  by catalog.ts's PLANS array order (free < pro < team < business). */
export function planMeetsMinimum(planId: string, minPlan: PlanId): boolean {
  return planRank(planId) >= planRank(minPlan);
}

/**
 * May this user's schedules run as often as every `intervalHours` hours (see
 * lib/scanner/schedule-timing.ts's FREQUENCIES)? Read from the plan's
 * scheduleMinIntervalHours, so billing off allows everything and the pre-4.0
 * floor keeps the old frequencies until the plan-changes date.
 */
export async function userMeetsScheduleFrequency(
  userId: number,
  intervalHours: number,
): Promise<boolean> {
  const limits = await getUserPlanLimits(userId);
  return !limits || intervalHours >= limits.scheduleMinIntervalHours;
}

/**
 * True when the user's plan is at or above `minPlan`. Billing off allows it
 * (a self-hosted deployment never hits a plan wall), and a staff caller is
 * evaluated as Pro, the same substitution getUserPlanLimits makes.
 *
 * Used to gate the premium result-panel refreshes (DNS / ports / screenshot)
 * on the server, mirroring the client's PREMIUM_FEATURES gate.
 */
export async function userMeetsMinimumPlan(
  userId: number,
  minPlan: PlanId,
): Promise<boolean> {
  const billingEnabled = await getSetting("BILLING_ENABLED");
  if (!billingEnabled) return true;

  const plan = await getUserPlan(userId);
  return planMeetsMinimum(plan === "staff" ? "pro" : plan, minPlan);
}

/**
 * May this user use a feature the 4.0 plans put behind a tier
 * (FEATURE_MIN_PLAN)? Every one of them used to be on every plan, so before
 * the plan-changes date the answer is yes for everybody.
 */
export async function userHasPlanFeature(
  userId: number,
  feature: PlanFeature,
): Promise<boolean> {
  if (!(await planChangesInEffect())) return true;
  return userMeetsMinimumPlan(userId, FEATURE_MIN_PLAN[feature]);
}

/** The refusal a route returns for a gated feature, naming the plan. */
export function planFeatureMessage(what: string, feature: PlanFeature): string {
  const plan = getPlanById(FEATURE_MIN_PLAN[feature])?.name ?? "a paid";
  return `${what} is included from the ${plan} plan. Upgrade to use it.`;
}

/**
 * What the in-app notice before the 4.0 plan changes tells an account on
 * `plan`, or null once they apply (or with billing off, where they never
 * do). The retention is the plan's own, without the pre-4.0 floor, since it
 * is what the account keeps after the date.
 */
export async function planChangeNotice(
  plan: Awaited<ReturnType<typeof getUserPlan>>,
): Promise<{ effectiveDate: string; historyRetentionDays: number } | null> {
  const settings = await getSettings([
    "BILLING_ENABLED",
    "BILLING_PLAN_CHANGES_EFFECTIVE_DATE",
  ] as const);
  const effectiveDate = String(settings.BILLING_PLAN_CHANGES_EFFECTIVE_DATE);
  if (
    !settings.BILLING_ENABLED ||
    !/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) ||
    planChangesInEffectOn(effectiveDate, new Date())
  ) {
    return null;
  }
  const id = (plan === "staff" ? "pro" : normalizePlanId(plan)) as PlanId;
  const keys = PLAN_LIMIT_KEYS[id] ?? PLAN_LIMIT_KEYS.free;
  return {
    effectiveDate,
    historyRetentionDays: Number(await getSetting(keys.historyRetentionDays)),
  };
}

/**
 * How many days back a history list may show for this user, or -1 for all
 * of it. The same window lib/database/cleanup.ts deletes outside of, so a
 * list never hides a scan that still exists: -1 with billing off and, through
 * the pre-4.0 floor, before the plan-changes date.
 */
export async function visibleHistoryDays(userId: number): Promise<number> {
  return (await getUserPlanLimits(userId))?.historyRetentionDays ?? -1;
}
