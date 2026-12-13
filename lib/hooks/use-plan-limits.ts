"use client";

import { useEffect, useState } from "react";
import { PLANS, type PlanId, type PlanLimits } from "@/lib/billing/catalog";
import { API, BILLING_ENABLED } from "@/lib/config/client-constants";

export type AllPlanLimits = Record<PlanId, PlanLimits>;

/**
 * The shipped catalog copy, used until the live values arrive and whenever
 * they cannot be fetched. It is only a fallback: the numbers a route actually
 * enforces come from the admin-editable BILLING_* settings, which is what
 * GET /api/v3/billing/plan-limits resolves.
 *
 * tests/lib/billing/plan-limits-drift.test.ts asserts this copy equals the
 * registry defaults for every plan and every field, so falling back to it can
 * never quote a number the deployment never shipped.
 */
export const CATALOG_PLAN_LIMITS: AllPlanLimits = PLANS.reduce((acc, plan) => {
  acc[plan.id] = plan.limits;
  return acc;
}, {} as AllPlanLimits);

/**
 * Map one GET /api/v3/billing/plan-limits response body onto AllPlanLimits.
 *
 * Split out of the hook so it can be tested without a DOM. Any field that
 * does not resolve to a finite number keeps the catalog value rather than
 * propagating NaN into a price comparison.
 */
export function parsePlanLimits(data: unknown): AllPlanLimits {
  const body = (data ?? {}) as Record<string, unknown>;
  const out = {} as AllPlanLimits;

  for (const plan of PLANS) {
    const raw = (body[plan.id] ?? {}) as Record<string, unknown>;
    const merged = { ...plan.limits };
    for (const field of Object.keys(plan.limits) as (keyof PlanLimits)[]) {
      // typeof, not Number(): Number(null), Number("") and Number([]) are all
      // 0, and 0 is the "this tier does not get the feature at all" sentinel.
      // Coercing would have turned a malformed field into a cross in the
      // comparison table rather than into the fallback.
      const value = raw[field];
      if (typeof value === "number" && Number.isFinite(value)) {
        merged[field] = value;
      }
    }
    out[plan.id] = merged;
  }

  return out;
}

// One request per page load, shared by every hook instance. A scan result puts
// an upgrade modal behind each re-runnable panel (DNS, ports, screenshot) and
// the pricing and checkout pages read the same numbers, so a per-instance fetch
// sent four to six identical requests, and a table that rendered the catalog
// first visibly swapped to the live numbers after paint.
const CACHE_TTL_MS = 5 * 60_000;

let pending: Promise<AllPlanLimits | null> | null = null;
let loaded: { limits: AllPlanLimits; at: number } | null = null;

/**
 * Fetch the live limits once and hand every caller the same promise. Resolves
 * to null when they cannot be fetched, and forgets the failure, so the next
 * caller tries again instead of the session keeping the catalog.
 */
export function loadPlanLimits(
  now: number = Date.now(),
): Promise<AllPlanLimits | null> {
  if (loaded && now - loaded.at < CACHE_TTL_MS) {
    return Promise.resolve(loaded.limits);
  }
  if (pending) return pending;
  // Derived from API.BILLING rather than written out, so the api version
  // segment keeps exactly one definition.
  const request: Promise<AllPlanLimits | null> = fetch(
    `${API.BILLING}/plan-limits`,
  )
    .then((res) => (res.ok ? res.json() : null))
    .then((data) => {
      if (!data) return null;
      const limits = parsePlanLimits(data);
      loaded = { limits, at: now };
      return limits;
    })
    .catch(() => null)
    .finally(() => {
      if (pending === request) pending = null;
    });
  pending = request;
  return request;
}

/** Forget what was fetched. For tests: nothing in the app needs it. */
export function resetPlanLimitsCache(): void {
  pending = null;
  loaded = null;
}

/**
 * Every plan's limits, resolved live from the admin-editable billing settings
 * rather than read out of the shipped catalog.
 *
 * The pricing table, the upgrade modal and the checkout summary all quote
 * these numbers to a user who is about to pay for them, while enforcement
 * reads the settings registry. Any one of the 48 admin edits used to leave
 * the two disagreeing with no signal (AUDIT-011#drift-10). Falls back to the
 * catalog until the fetch resolves, so first paint and a failed fetch both
 * render today's values instead of nothing.
 *
 * With billing switched off (a self-hosted deployment) nothing quotes a price,
 * so nothing is fetched.
 */
export function usePlanLimits(): AllPlanLimits {
  const [limits, setLimits] = useState<AllPlanLimits>(CATALOG_PLAN_LIMITS);

  useEffect(() => {
    if (!BILLING_ENABLED) return;
    let cancelled = false;
    void loadPlanLimits().then((live) => {
      if (!cancelled && live) setLimits(live);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  return limits;
}
