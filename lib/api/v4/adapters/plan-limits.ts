import type { PlanLimits } from "@/lib/billing/catalog";

import type { V4PlanLimits } from "../public-types";
import type { V4Adapter } from "../types";

import { isRecord, type JsonObject } from "./shape";

/** Every limit v4 sends. Typed over PlanLimits, so a new one is a decision. */
export const PLAN_LIMIT_FIELDS = Object.keys({
  dailyScans: true,
  apiKeys: true,
  apiRequestsPerDay: true,
  teams: true,
  teamMembers: true,
  webhooks: true,
  scheduledScans: true,
  bulkScanUrls: true,
  crawlPages: true,
  githubReviewTokensPerWindow: true,
  aiTokensPerWindow: true,
  browserbaseMinutesPerMonth: true,
  concurrentScans: true,
  scheduleMinIntervalHours: true,
  verifiedDomains: true,
  historyRetentionDays: true,
} satisfies Record<keyof PlanLimits, true>) as (keyof PlanLimits)[];

/**
 * GET /billing/plan-limits. v3 answers the plans at the top level and spells
 * unlimited -1; v4 puts them under `plans`, so the answer can grow, and spells
 * unlimited null like every other limit it sends.
 */
export const planLimitsAdapter: V4Adapter = (body) => {
  if (!isRecord(body)) return { body };
  const plans: JsonObject = {};
  for (const [id, limits] of Object.entries(body)) {
    if (!isRecord(limits)) continue;
    plans[id] = Object.fromEntries(
      PLAN_LIMIT_FIELDS.map((field) => [
        field,
        limits[field] === -1 ? null : limits[field],
      ]),
    );
  }
  return { body: { plans } as unknown as V4PlanLimits };
};
