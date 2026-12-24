import { PLANS as LIB_PLANS } from "@/lib/billing/catalog";
import type { AllPlanLimits } from "@/lib/hooks/use-plan-limits";
import type { PlanSpec } from "@/components/pricing/pricing-cards";
import type { Formatters } from "@/lib/i18n/format";
import { TOTAL_CHECKS_LABEL } from "@/lib/config/client-constants";
import { cadenceLabel, historyLabel } from "@/components/pricing/plan-words";
// Retention is a per-plan config value, and a deployment can still set it to -1
// (never delete). What the page says about history follows the value, never a
// number typed here (AUDIT-014#mkt-08).
import { EVERY_PLAN_KEEPS_HISTORY } from "@/components/pricing/what-paying-buys";

// Generate pricing page plans from centralized config.

type Translate = (
  key: string,
  values?: Record<string, string | number>,
) => string;

/** Spec-block value. -1 is the unlimited sentinel, 0 means the tier does not
 *  get the thing at all, which is a real answer in a comparison and not a
 *  reason to hide the row. Matches the `quota()` helper the comparison table
 *  below the cards uses, so a value never reads one way in the cards and
 *  another way in the table. The tone travels beside the words because the
 *  words change with the language and the highlighting must not. */
function spec(
  label: string,
  n: number,
  t: Translate,
  fmt: Formatters,
): PlanSpec {
  if (n === -1) return { label, value: t("unlimited"), tone: "unlimited" };
  if (n === 0) return { label, value: t("none"), tone: "none" };
  return { label, value: fmt.number(n) ?? String(n) };
}

// The `positioning` lines say who the tier is FOR, which is the one thing the
// numbers under them cannot say. Keyed by id with a fallback to the catalog
// copy so an added tier still renders something.
const POSITIONED_PLANS = ["free", "pro", "team", "business"];

// Everything that is identical on all four tiers, stated once here so the
// comparison table below can be nothing but differences. Rows whose cells were
// all ticks (AI chat, the REST API, the whole "Included on every plan"
// section) used to sit in that table saying nothing sixteen cells at a time;
// they are covered by this paragraph instead.
export function universalCopy(t: Translate): string {
  return [
    t("universalEngine", { checks: TOTAL_CHECKS_LABEL }),
    t("universalFeatures"),
    t(EVERY_PLAN_KEEPS_HISTORY ? "universalHistory" : "universalSelfHost"),
    t("universalClose"),
  ].join(" ");
}

/**
 * The plan cards, built from `limits` rather than the catalog copy in
 * lib/billing/catalog.ts. Those are resolved from the admin-editable BILLING_*
 * settings the API enforces against (lib/hooks/use-plan-limits.ts), so a
 * deployment that raises a quota in /admin does not keep advertising the old
 * number, and the cards cannot disagree with the comparison table below them
 * on the same page (AUDIT-011#drift-10).
 */
export function buildPlans(
  limits: AllPlanLimits,
  t: Translate,
  fmt: Formatters,
) {
  return LIB_PLANS.map((libPlan) => {
    const planLimits = limits[libPlan.id];

    return {
      id: libPlan.id,
      stripeId: libPlan.id === "free" ? null : libPlan.id,
      name: libPlan.name,
      positioning: POSITIONED_PLANS.includes(libPlan.id)
        ? t(`positioning.${libPlan.id}`)
        : libPlan.description,
      price: libPlan.priceInCents / 100,
      interval: "month" as const,
      monitoredSites: planLimits.scheduledScans,
      popular: libPlan.id === "pro",
      // The same five labels in the same order on every plan, led by the
      // number a buyer is really choosing between: how many sites are watched
      // and how often. Scans a day are an abuse limit, not a feature, so they
      // live in the table below and not here. Everything equal across tiers
      // moved to the strip under the rail.
      specs: [
        {
          label: t("specSites"),
          value: t("monitoredValue", {
            count: fmt.number(planLimits.scheduledScans) ?? "",
            cadence: cadenceLabel(planLimits.scheduleMinIntervalHours, t),
          }),
        },
        {
          label: t("specHistory"),
          value: historyLabel(planLimits.historyRetentionDays, t),
        },
        spec(t("specBrowser"), planLimits.browserbaseMinutesPerMonth, t, fmt),
        spec(t("specWebhooks"), planLimits.webhooks, t, fmt),
        // Seats only mean something on a team you own: joining someone
        // else's team counts against their plan, not yours.
        {
          label: t("specTeams"),
          value:
            planLimits.teams === 0
              ? t("teamsJoinOnly")
              : planLimits.teams === -1
                ? t("unlimited")
                : t("teamsValue", {
                    teams: fmt.number(planLimits.teams) ?? "",
                    seats:
                      planLimits.teamMembers === -1
                        ? t("unlimited")
                        : (fmt.number(planLimits.teamMembers) ?? ""),
                  }),
          tone: planLimits.teams === 0 ? ("none" as const) : undefined,
        },
      ],
    };
  });
}
