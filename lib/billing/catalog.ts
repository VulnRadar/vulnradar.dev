// Billing Catalog (Source of Truth)

import { AI_USAGE_WINDOW_HOURS } from "@/lib/config/client-constants";
import {
  approxJobs,
  TOKENS_PER_VERIFICATION,
} from "@/lib/billing/ai-estimates";

// O4: Previously split across plans.ts and products.ts. Two divergent
// source-of-truth declarations for the same billing tiers led to
// drift (PRODUCTS had yearly variants that PLANS didn't know about).
// This module defines the Plan tier once and derives both the
// Stripe-facing Product list (monthly + yearly variants) and the
// application-facing Plan list (features + limits + badge).

export type PlanId = "free" | "pro" | "team" | "business";

export type BillingInterval = "month" | "year";

export interface PlanLimits {
  dailyScans: number;
  apiKeys: number;
  apiRequestsPerDay: number;
  teams: number;
  teamMembers: number;
  webhooks: number;
  scheduledScans: number;
  bulkScanUrls: number;
  /**
   * Pages ONE crawl may select to scan. Distinct from the deployment-wide
   * discovery cap (CONFIG_CRAWL_DISCOVER_MAX_PAGES, how many pages the picker
   * may find and list): a crawl can surface hundreds of pages, this is how
   * many of them the caller may actually queue. Never -1 (unlimited) at any
   * tier: an unbounded crawl is a denial-of-service against VulnRadar's own
   * scan pipeline, not a metered third-party cost. Enforced in
   * app/api/v3/scan/crawl/route.ts and mirrored by the client picker through
   * lib/billing/crawl-page-limits.ts.
   */
  crawlPages: number;
  /**
   * AI tokens (prompt + completion) allowed per fixed AI_USAGE_WINDOW_HOURS
   * window for GitHub repo AI code review, using VulnRadar's own AI --
   * the exact same window aiTokensPerWindow below resets on (see
   * lib/billing/github-review-usage.ts, which imports its window
   * resolution directly from lib/billing/ai-usage.ts rather than keeping
   * an independent window-length setting). Kept as its own field/table
   * rather than folded into aiTokensPerWindow because a whole-repo review
   * call is a very different size than one chat/verify/summary call, not
   * because it runs on a different cadence. Like every other field
   * here, -1 (unlimited) is never valid, as for every limit: VulnRadar's AI usage runs
   * through subsidized/free-tier provider capacity, not an unlimited
   * budget, so even the top tier gets a real finite number. Bringing your
   * own AI key bypasses this cap entirely (see
   * lib/billing/github-review-usage.ts) instead of raising it.
   */
  githubReviewTokensPerWindow: number;
  /**
   * AI tokens (prompt + completion) allowed per fixed AI_USAGE_WINDOW_HOURS
   * window, combined across AI chat, AI finding verification, and AI scan
   * summaries. Separate from githubReviewTokensPerWindow above, which
   * covers a different, much-larger-per-call feature on the same window
   * through its own table -- see lib/billing/ai-usage.ts. Same "never -1
   * (unlimited), even at the top tier" rule as that field, for the same
   * reason: VulnRadar's AI usage runs through subsidized/free-tier
   * provider capacity here too. Bringing your own AI key bypasses this
   * cap entirely (see lib/billing/ai-usage.ts) instead of raising it.
   */
  aiTokensPerWindow: number;
  /**
   * Live-browser (Browserbase) session minutes allowed per calendar month
   * -- see lib/billing/browserbase-usage.ts. A single session is separately
   * capped at BROWSERBASE_MAX_TTL_SECONDS regardless of how much of this
   * monthly allowance remains. Unlike dailyScans/apiRequestsPerDay, this is
   * never -1 (unlimited) at any tier: Browserbase is a real
   * paid third-party API, the same "no tier is an unbounded budget"
   * reasoning as githubReviewTokensPerWindow/aiTokensPerWindow above. A
   * purchased top-up (users.browserbase_credit_seconds_balance) is spent
   * only as a fallback once this free monthly allowance is exhausted.
   */
  browserbaseMinutesPerMonth: number;
  /**
   * Max scans a user may have in status 'pending' or 'running' at once --
   * see lib/rate-limiting/concurrent-scans.ts. Distinct from dailyScans
   * (a calendar-day total): VulnRadar runs as one persistent Node process
   * with no job queue (see lib/scanner/execute-scan.ts), so every
   * concurrently-running scan shares that one process's resources. This is
   * a real capacity limit, not a demand-shaping one -- a single URL scan
   * (POST /scan) and a crawl's own tracker row both count; a crawl's
   * individual page rows do not (they're written directly as 'completed'
   * once already scanned, never occupy a 'pending'/'running' slot of
   * their own), and neither do a bulk batch's rows still waiting their
   * turn: only the one it is scanning counts.
   */
  concurrentScans: number;
  /**
   * The fastest cadence this plan's scheduled scans may run at, as the
   * shortest interval in hours between two runs: 168 weekly, 24 daily, 6
   * every six hours, 1 hourly. Checked when a schedule is created or changed
   * (userMeetsScheduleFrequency) and again by the worker, which slows a
   * faster schedule down to this pace after a downgrade.
   */
  scheduleMinIntervalHours: number;
  /** Domains the user may have added for ownership verification at once. */
  verifiedDomains: number;
  /**
   * Days of scan history kept. Enforced by lib/database/cleanup.ts, and only
   * from BILLING_PLAN_CHANGES_EFFECTIVE_DATE on, never while billing is off.
   */
  historyRetentionDays: number;
}

export interface PlanBadge {
  text: string;
  color: string;
}

export interface Plan {
  id: PlanId;
  name: string;
  description: string;
  priceInCents: number; // Monthly price (yearly is derived)
  features: string[];
  limits: PlanLimits;
  badge?: PlanBadge;
}

// The four plans from the owner's pricing spec (2026-12-20). No limit is -1
// (unlimited) on any plan: tests/lib/billing/catalog.test.ts pins every
// number below to the spec table. The feature bullets name only what exists
// in the product today; anything the spec gates that is not built yet is on
// the roadmap, not here.
export const PLANS: readonly Plan[] = [
  {
    id: "free",
    name: "Free",
    description: "Every check, and two sites watched every week.",
    priceInCents: 0,
    features: [
      "Every check on every plan, nothing held back behind a tier",
      "2 monitored sites, checked weekly",
      "PDF, JSON, SARIF, CSV, Markdown and compliance-mapped export",
      "Diff any two runs of the same URL",
      "CLI, GitHub Action and a status badge",
      "Email alerts and 1 webhook",
    ],
    limits: {
      dailyScans: 20,
      apiKeys: 1,
      apiRequestsPerDay: 100,
      teams: 0,
      teamMembers: 1,
      webhooks: 1,
      scheduledScans: 2,
      bulkScanUrls: 5,
      crawlPages: 25,
      githubReviewTokensPerWindow: 0,
      aiTokensPerWindow: 80_000,
      browserbaseMinutesPerMonth: 10,
      concurrentScans: 1,
      scheduleMinIntervalHours: 168,
      verifiedDomains: 3,
      historyRetentionDays: 183,
    },
  },
  {
    id: "pro",
    name: "Pro",
    description: "Ten sites checked daily, with alerts where you already talk.",
    priceInCents: 900,
    features: [
      "Everything in Free",
      "10 monitored sites, checked daily",
      "Slack, Discord and Microsoft Teams alerts",
      "An alert when a scan comes back worse than the last one",
      "Custom badge builder",
      "Open GitHub issues from findings",
      "Priority live-browser queue",
      `More AI: about ${approxJobs(2_000_000, TOKENS_PER_VERIFICATION)} finding verifications per ${AI_USAGE_WINDOW_HOURS} hours`,
    ],
    limits: {
      dailyScans: 200,
      apiKeys: 10,
      apiRequestsPerDay: 5_000,
      teams: 0,
      teamMembers: 1,
      webhooks: 5,
      scheduledScans: 10,
      bulkScanUrls: 25,
      crawlPages: 100,
      githubReviewTokensPerWindow: 1_000_000,
      aiTokensPerWindow: 2_000_000,
      browserbaseMinutesPerMonth: 60,
      concurrentScans: 3,
      scheduleMinIntervalHours: 24,
      verifiedDomains: 10,
      historyRetentionDays: 730,
    },
    badge: { text: "Pro", color: "#3b82f6" },
  },
  {
    id: "team",
    name: "Team",
    description: "Thirty sites every six hours, shared with up to ten people.",
    priceInCents: 2900,
    features: [
      "Everything in Pro",
      "30 monitored sites, every 6 hours",
      "Teams of up to 10, with roles",
    ],
    limits: {
      dailyScans: 750,
      apiKeys: 25,
      apiRequestsPerDay: 20_000,
      teams: 3,
      teamMembers: 10,
      webhooks: 25,
      scheduledScans: 30,
      bulkScanUrls: 100,
      crawlPages: 250,
      githubReviewTokensPerWindow: 5_000_000,
      aiTokensPerWindow: 8_000_000,
      browserbaseMinutesPerMonth: 300,
      concurrentScans: 5,
      scheduleMinIntervalHours: 6,
      verifiedDomains: 50,
      historyRetentionDays: 1_095,
    },
    badge: { text: "Team", color: "#10b981" },
  },
  {
    id: "business",
    name: "Business",
    description: "A hundred sites checked hourly, for teams of up to fifty.",
    priceInCents: 7900,
    features: [
      "Everything in Team",
      "100 monitored sites, checked hourly",
      "Teams of up to 50",
    ],
    limits: {
      dailyScans: 2_000,
      apiKeys: 100,
      apiRequestsPerDay: 50_000,
      teams: 10,
      teamMembers: 50,
      webhooks: 100,
      scheduledScans: 100,
      bulkScanUrls: 250,
      crawlPages: 500,
      githubReviewTokensPerWindow: 10_000_000,
      aiTokensPerWindow: 16_000_000,
      browserbaseMinutesPerMonth: 1_000,
      concurrentScans: 10,
      scheduleMinIntervalHours: 1,
      verifiedDomains: 200,
      historyRetentionDays: 2_555,
    },
    badge: { text: "Business", color: "#f59e0b" },
  },
];

/**
 * Plan ids from before 4.0, mapped to the plan that replaced each. The
 * database is migrated (lib/database/schema/plan-id-migration.mjs), but Stripe
 * still names them: a subscription bought before 4.0 bills a price whose
 * vulnradar_id is "core_supporter_monthly" until it ends, so every read of a
 * plan id from outside this module goes through normalizePlanId.
 */
export const LEGACY_PLAN_IDS: Readonly<Record<string, PlanId>> = {
  core_supporter: "pro",
  pro_supporter: "pro",
  elite_supporter: "team",
};

/** A current plan id for any plan id this app has ever written. */
export function normalizePlanId(planId: string): string {
  return LEGACY_PLAN_IDS[planId] ?? planId;
}

/**
 * Features a plan unlocks, beyond its numeric limits, with the cheapest plan
 * that includes each. Every one of them was on every plan before 4.0, so
 * none is enforced before BILLING_PLAN_CHANGES_EFFECTIVE_DATE (see
 * userHasPlanFeature in lib/billing/plan-limits.ts).
 */
export const FEATURE_MIN_PLAN = {
  chat_alerts: "pro",
  regression_alerts: "pro",
  badge_builder: "pro",
  github_issues: "pro",
} as const satisfies Record<string, PlanId>;

export type PlanFeature = keyof typeof FEATURE_MIN_PLAN;

// Stripe-facing Products (derived from PLANS)

// Each paid plan generates two products: one monthly, one yearly that
// costs ten monthly payments (two months free). Free has no product.

export interface Product {
  id: string;
  planId: PlanId;
  name: string;
  description: string;
  priceInCents: number;
  interval: BillingInterval;
  scansPerDay: number;
}

/** A yearly plan is charged this many monthly payments: two months free. */
const YEARLY_MONTHS_CHARGED = 10;

export const PRODUCTS: readonly Product[] = PLANS.flatMap((plan) => {
  if (plan.priceInCents === 0) return [];
  const monthly: Product = {
    id: `${plan.id}_monthly`,
    planId: plan.id,
    name: plan.name,
    description: plan.description,
    priceInCents: plan.priceInCents,
    interval: "month",
    scansPerDay: plan.limits.dailyScans,
  };
  const yearlyPrice = plan.priceInCents * YEARLY_MONTHS_CHARGED;
  const yearly: Product = {
    id: `${plan.id}_yearly`,
    planId: plan.id,
    name: `${plan.name} (Yearly)`,
    description: plan.description,
    priceInCents: yearlyPrice,
    interval: "year",
    scansPerDay: plan.limits.dailyScans,
  };
  return [monthly, yearly];
});

/**
 * Monthly-equivalent revenue for a subscription at the given billing interval.
 * A yearly plan is charged its discounted annual price up front, so its MRR
 * contribution is that annual price spread over 12 months, NOT the full monthly
 * list price -- counting a yearly subscriber at the monthly price overstates
 * MRR by the two free months. Anything other than "year" (including a null
 * interval) is treated as monthly. Used by the admin billing overview.
 */
export function monthlyEquivalentCents(
  monthlyPriceInCents: number,
  interval: string | null | undefined,
): number {
  if (interval === "year") {
    return Math.round((monthlyPriceInCents * YEARLY_MONTHS_CHARGED) / 12);
  }
  return monthlyPriceInCents;
}

// Lookup helpers

export function getPlanById(planId: string): Plan | undefined {
  const id = normalizePlanId(planId);
  return PLANS.find((p) => p.id === id);
}

export function getFreePlan(): Plan {
  return PLANS.find((p) => p.id === "free")!;
}

export function isPaidPlan(planId: string): boolean {
  const plan = getPlanById(planId);
  return plan ? plan.priceInCents > 0 : false;
}

export function getPaidPlans(): readonly Plan[] {
  return PLANS.filter((p) => p.priceInCents > 0);
}

export function getApiLimitForPlan(planId: string): number {
  return (getPlanById(planId) ?? getFreePlan()).limits.apiRequestsPerDay;
}

/** The plan a Stripe catalog id ("pro_monthly", or a pre-4.0
 *  "core_supporter_yearly") or a bare plan id names, or "free". */
export function getPlanFromProductId(productId: string): PlanId {
  const id = normalizePlanId(productId.replace(/_(monthly|yearly)$/, ""));
  return PLANS.find((p) => p.id === id)?.id ?? "free";
}
