import { tool } from "ai";
import { z } from "zod";

import {
  PRODUCT_FACT_TOPICS,
  getProductFacts,
  type ProductFactTopic,
} from "@/lib/ai/product-facts";
import {
  PRODUCTS,
  PLANS,
  type PlanId,
  type PlanLimits,
} from "@/lib/billing/catalog";
import { getAllPlanLimits } from "@/lib/billing/plan-limits";
import { getUserPlan } from "@/lib/rate-limiting/daily-limits";
import { getSetting } from "@/lib/config/runtime-config";
import {
  AI_USAGE_WINDOW_HOURS,
  BILLING_HISTORY_RETENTION,
} from "@/lib/config/client-constants";

/**
 * Tools that answer from facts computed in code rather than from the
 * knowledge files or the reader's own account.
 *
 * get_plans reads the same resolver the routes enforce against. The prompt it
 * replaces printed the compile-time PLANS array, which is the shipped default:
 * after any admin edit of a BILLING_* setting it described limits nobody was
 * held to, and the prompt itself told the model to trust the reader over it.
 */

/** Every limit, worded the way a reader asks about it. A Record, so a limit
 *  added to PlanLimits fails to compile here until it has a name. */
const LIMIT_LABELS: Record<keyof PlanLimits, string> = {
  dailyScans: "scans per day",
  concurrentScans: "scans running at once",
  apiKeys: "API keys",
  apiRequestsPerDay: "API calls per day",
  bulkScanUrls: "URLs per bulk scan",
  crawlPages: "pages per crawl",
  scheduledScans: "monitored sites (scheduled scans)",
  scheduleMinIntervalHours:
    "hours between runs of a monitored site, at the fastest",
  verifiedDomains: "verified domains",
  historyRetentionDays: "days of scan history kept",
  webhooks: "webhooks",
  teams: "teams",
  teamMembers: "members per team",
  aiTokensPerWindow: `AI tokens per ${AI_USAGE_WINDOW_HOURS}h window`,
  githubReviewTokensPerWindow: `GitHub review AI tokens per ${AI_USAGE_WINDOW_HOURS}h window`,
  browserbaseMinutesPerMonth: "live-browser minutes per month",
};

/** -1 is unlimited and 0 means the plan does not include the feature. */
function limitValue(n: number): number | string {
  if (n === -1) return "unlimited";
  return n === 0 ? "not included" : n;
}

function usd(cents: number, suffix: string): string {
  const dollars = cents / 100;
  return `$${Number.isInteger(dollars) ? dollars : dollars.toFixed(2)}${suffix}`;
}

function retention(id: PlanId): string {
  const days = BILLING_HISTORY_RETENTION[id];
  return days === -1 ? "unlimited" : `${days} days`;
}

/**
 * @param userId the signed-in reader, to mark their own plan. Omit it and no
 *   plan is marked, which is what a session that must not read account data
 *   (staff impersonation) gets.
 */
export async function getPlans(userId?: number) {
  if (!(await getSetting("BILLING_ENABLED"))) {
    // With billing off every plan-gated cap is lifted; only the daily scan
    // count can still be set, by BILLING_UNLIMITED_MODE_LIMIT.
    const cap = Number(await getSetting("BILLING_UNLIMITED_MODE_LIMIT"));
    return {
      billingEnabled: false,
      note: `Billing is off on this deployment: there are no paid plans and nothing is limited by plan. ${
        cap === -1
          ? "Scans per day are unlimited too."
          : `Every account is held to ${cap} scans per day.`
      }`,
    };
  }

  const [limits, plan] = await Promise.all([
    getAllPlanLimits(),
    userId === undefined ? undefined : getUserPlan(userId),
  ]);
  // The staff tag means the Pro plan's limits.
  const current = plan === "staff" ? "pro" : plan;

  return {
    billingEnabled: true,
    note: "Read live from this deployment's settings, so these are the limits being enforced. Prices are per month; the yearly price is what a yearly subscription costs up front.",
    ...(plan === "staff"
      ? {
          yourPlanNote:
            "The reader's account is staff, which gets the Pro limits.",
        }
      : {}),
    plans: PLANS.map((p) => {
      const yearly = PRODUCTS.find((x) => x.id === `${p.id}_yearly`);
      return {
        id: p.id,
        name: p.name,
        ...(p.id === current ? { yourPlan: true } : {}),
        price: p.priceInCents === 0 ? "Free" : usd(p.priceInCents, "/mo"),
        ...(yearly ? { yearlyPrice: usd(yearly.priceInCents, "/yr") } : {}),
        scanHistory: retention(p.id),
        limits: Object.fromEntries(
          (Object.keys(LIMIT_LABELS) as (keyof PlanLimits)[]).map((field) => [
            LIMIT_LABELS[field],
            limitValue(limits[p.id][field]),
          ]),
        ),
      };
    }),
  };
}

export const FACT_TOOL_NAMES = ["get_plans", "get_product_facts"] as const;

export function buildFactTools(userId?: number) {
  return {
    get_plans: tool({
      description:
        "The plans this deployment enforces right now: price and limits for daily scans, API keys, API calls, bulk URLs, crawl pages, teams, webhooks and more, read from live settings. Use it for any plan, price or limit question. Says when billing is off and nothing is limited.",
      inputSchema: z.object({}),
      execute: async () => getPlans(userId),
    }),
    get_product_facts: tool({
      description:
        "Short facts that are not in the docs: scanner categories and check counts, what a scan's verdict fields mean, active probes, self-hosting guardrails, who makes VulnRadar.",
      inputSchema: z.object({
        topic: z.enum(PRODUCT_FACT_TOPICS),
      }),
      execute: async ({ topic }: { topic: ProductFactTopic }) => ({
        topic,
        facts: getProductFacts(topic),
      }),
    }),
  };
}
