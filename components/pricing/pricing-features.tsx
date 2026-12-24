"use client";

import { useState } from "react";
import { Check, Minus } from "lucide-react";
import { useTranslations } from "next-intl";
import { InfoHint } from "@/components/shared/info-hint";
import { PlanSwitcher } from "./plan-switcher";
import { DEFAULT_PHONE_PLAN_ID } from "./pricing-sections";
import {
  FEATURE_MIN_PLAN,
  PLANS,
  type PlanFeature,
} from "@/lib/billing/catalog";
import { cadenceLabel, historyLabel } from "./plan-words";
import { cn } from "@/lib/ui/utils";
import {
  approxJobs,
  TOKENS_PER_GITHUB_REVIEW,
  TOKENS_PER_VERIFICATION,
} from "@/lib/billing/ai-estimates";
import { useFormatters } from "@/lib/i18n/hooks";
import type { Formatters } from "@/lib/i18n/format";
import { usePlanLimits, type AllPlanLimits } from "@/lib/hooks/use-plan-limits";
import {
  AI_USAGE_WINDOW_HOURS,
  GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS,
} from "@/lib/config/client-constants";

/** A cell is a tick, a dash, or words. `unlimited` rides along with the words
 *  because the highlight must not depend on what language they are in. */
type CellValue = boolean | { text: string; unlimited?: boolean };

type Translate = (
  key: string,
  values?: Record<string, string | number>,
) => string;

interface Words {
  t: Translate;
  fmt: Formatters;
}

/** -1 means unlimited, 0 means the tier does not get the feature at all. */
function quota(n: number, { t, fmt }: Words): CellValue {
  if (n === -1) return { text: t("unlimited"), unlimited: true };
  if (n === 0) return false;
  return { text: fmt.number(n) ?? String(n) };
}

/**
 * aiTokensPerWindow is never -1 or 0 (see the PlanLimits doc comment in
 * lib/billing/catalog.ts), so this only needs the token count plus the
 * reset cadence, pulled from the same setting the API enforces so the
 * copy can't drift from it. Covers AI finding verification only -- chat
 * and AI scan summaries are free/unmetered on every plan (shown as their
 * own included row below). GitHub AI code review resets on this exact
 * same window through its own separate cap (see githubReviewQuota below).
 */
function aiUsageQuota(n: number, { t }: Words): CellValue {
  return {
    text: t("aiVerifyWindow", {
      count: approxJobs(n, TOKENS_PER_VERIFICATION),
      hours: AI_USAGE_WINDOW_HOURS,
    }),
  };
}

/**
 * githubReviewTokensPerWindow: 0 means the tier has no token budget of its
 * own. That is NOT the same as "no access", and rendering a cross for it was
 * wrong: lib/billing/github-review-usage.ts gives a 0-budget plan one free
 * review every GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS, so the comparison table
 * was denying a capability Free actually has (AUDIT-011#drift-23). Say what
 * the user gets instead.
 */
function githubReviewQuota(n: number, { t }: Words): CellValue {
  if (n === 0) {
    return {
      text: t("freeReview", { hours: GITHUB_REVIEW_FREE_TRIAL_WINDOW_HOURS }),
    };
  }
  return {
    text: t("aiReviewWindow", {
      count: approxJobs(n, TOKENS_PER_GITHUB_REVIEW),
      hours: AI_USAGE_WINDOW_HOURS,
    }),
  };
}

function retention(days: number, { t }: Words): CellValue {
  return days === -1
    ? { text: t("unlimited"), unlimited: true }
    : { text: historyLabel(days, t) };
}

/** A tick when the plan is the feature's cheapest plan or above it. Read from
 *  the same map the routes gate on, so the table cannot promise a feature to a
 *  plan the API refuses it. */
function includes(planId: string, feature: PlanFeature): boolean {
  const need = PLANS.findIndex((p) => p.id === FEATURE_MIN_PLAN[feature]);
  return PLANS.findIndex((p) => p.id === planId) >= need;
}

interface Row {
  label: string;
  values: CellValue[];
}

interface Section {
  title: string;
  rows: Row[];
}

/**
 * Every row's numbers come from `limits`, which usePlanLimits resolves from
 * the admin-editable BILLING_* settings the API actually enforces against.
 *
 * This table used to be built from lib/billing/catalog.ts's hardcoded PLANS[]
 * copy, under a comment claiming it "cannot drift from what the API actually
 * enforces". It could: enforcement resolves 48 registry settings
 * (lib/billing/plan-limits.ts), and any one admin edit desynchronised the
 * advertised number from the charged one, on the page where someone decides
 * what to pay (AUDIT-011#drift-10).
 */
function buildSections(limits: AllPlanLimits, words: Words): Section[] {
  const { t, fmt } = words;
  const each = (field: keyof AllPlanLimits[keyof AllPlanLimits]) =>
    PLANS.map((p) => limits[p.id][field]);

  return [
    {
      title: t("secMonitoring"),
      rows: [
        {
          label: t("rowMonitored"),
          values: PLANS.map((p) => ({
            text: t("monitoredValue", {
              count: fmt.number(limits[p.id].scheduledScans) ?? "",
              cadence: cadenceLabel(limits[p.id].scheduleMinIntervalHours, t),
            }),
          })),
        },
        {
          label: t("rowHistory"),
          values: each("historyRetentionDays").map((n) => retention(n, words)),
        },
        {
          label: t("rowDomains"),
          values: each("verifiedDomains").map((n) => quota(n, words)),
        },
      ],
    },
    {
      title: t("secScanning"),
      rows: [
        {
          label: t("rowScansPerDay"),
          values: each("dailyScans").map((n) => quota(n, words)),
        },
        {
          label: t("rowRunning"),
          values: each("concurrentScans").map((n) => quota(n, words)),
        },
        {
          label: t("rowBulk"),
          values: each("bulkScanUrls").map((n) => quota(n, words)),
        },
        {
          // Enforced since crawl shipped, advertised nowhere until now: a user
          // met this cap as a 403 mid-crawl rather than as a plan difference
          // (AUDIT-011#drift-23).
          label: t("rowCrawl"),
          values: each("crawlPages").map((n) => quota(n, words)),
        },
      ],
    },
    {
      title: t("secAlerts"),
      rows: [
        {
          label: t("rowChatAlerts"),
          values: PLANS.map((p) => includes(p.id, "chat_alerts")),
        },
        {
          label: t("rowRegressionAlerts"),
          values: PLANS.map((p) => includes(p.id, "regression_alerts")),
        },
        {
          label: t("rowBadgeBuilder"),
          values: PLANS.map((p) => includes(p.id, "badge_builder")),
        },
        {
          label: t("rowGithubIssues"),
          values: PLANS.map((p) => includes(p.id, "github_issues")),
        },
      ],
    },
    {
      title: t("secAi"),
      rows: [
        // "AI chat & AI scan summaries" used to sit here as four identical
        // ticks. So did "REST API and bearer tokens" below, and every row of an
        // "Included on every plan" section. A comparison table exists to make
        // differences findable, and a row that is the same in all four columns
        // is sixteen cells of noise between the reader and the rows that do
        // differ. They are stated once, in prose, in the strip under the plan
        // rail above (see UNIVERSAL in app/pricing/page.tsx).
        {
          label: t("rowAiVerify"),
          values: each("aiTokensPerWindow").map((n) => aiUsageQuota(n, words)),
        },
        {
          label: t("rowGithubReview"),
          values: each("githubReviewTokensPerWindow").map((n) =>
            githubReviewQuota(n, words),
          ),
        },
      ],
    },
    {
      title: t("secBrowser"),
      rows: [
        {
          label: t("rowBrowserMinutes"),
          values: each("browserbaseMinutesPerMonth").map((n) =>
            quota(n, words),
          ),
        },
        {
          label: t("rowBrowserPriority"),
          values: PLANS.map((p) => p.id !== "free"),
        },
      ],
    },
    {
      title: t("secApi"),
      rows: [
        {
          label: t("rowApiRequests"),
          values: each("apiRequestsPerDay").map((n) => quota(n, words)),
        },
        {
          label: t("rowApiKeys"),
          values: each("apiKeys").map((n) => quota(n, words)),
        },
        {
          label: t("rowWebhooks"),
          values: each("webhooks").map((n) => quota(n, words)),
        },
      ],
    },
    {
      title: t("secTeam"),
      rows: [
        {
          label: t("rowTeams"),
          values: each("teams").map((n) => quota(n, words)),
        },
        {
          label: t("rowTeamMembers"),
          // A plan that cannot own a team has no seats to give: joining
          // someone else's team counts against their plan.
          values: each("teamMembers").map((n, i) =>
            each("teams")[i] === 0 ? false : quota(n, words),
          ),
        },
      ],
    },
  ];
}

function Cell({ value, label }: { value: CellValue; label: string }) {
  const t = useTranslations("pricing");
  if (typeof value === "boolean") {
    return value ? (
      <>
        <Check className="h-4 w-4 text-primary mx-auto" aria-hidden="true" />
        <span className="sr-only">{t("cellIncluded", { label })}</span>
      </>
    ) : (
      <>
        <Minus
          className="h-4 w-4 text-muted-foreground/40 mx-auto"
          aria-hidden="true"
        />
        <span className="sr-only">{t("cellNotIncluded", { label })}</span>
      </>
    );
  }
  return (
    <span
      className={
        value.unlimited
          ? "text-sm font-medium text-primary tabular-nums"
          : "text-sm tabular-nums"
      }
    >
      {value.text}
    </span>
  );
}

/** The phone's value for one cell: words, since there is no column of ticks to
 *  line a symbol up against. */
function phoneValue(
  value: CellValue,
  t: Translate,
): { text: string; tone: string } {
  if (value === true) return { text: t("included"), tone: "text-foreground" };
  if (value === false) {
    return { text: t("notIncluded"), tone: "text-muted-foreground" };
  }
  return {
    text: value.text,
    tone: value.unlimited ? "text-primary" : "text-foreground",
  };
}

// Opaque versions of the row tints (bg-muted/30 on the header, /10 on a group
// title, /20 on hover), mixed over the card by hand so a row paints one flat
// colour in every state.
const HEAD_TINT =
  "bg-[color-mix(in_srgb,hsl(var(--muted))_30%,hsl(var(--card)))]";
const GROUP_TINT =
  "bg-[color-mix(in_srgb,hsl(var(--muted))_10%,hsl(var(--card)))]";
const ROW_HOVER_TINT =
  "hover:bg-[color-mix(in_srgb,hsl(var(--muted))_20%,hsl(var(--card)))]";

interface PricingFeaturesProps {
  /** The plan the phone list shows. Shared with the plan rail above, so one
   *  switch drives both. Left out, the list keeps its own (the loading
   *  skeleton renders this section on its own). */
  selectedPlanId?: string;
  onSelectPlan?: (planId: string) => void;
}

export function PricingFeatures({
  selectedPlanId: sharedPlanId,
  onSelectPlan: onSharedSelect,
}: PricingFeaturesProps) {
  const t = useTranslations("pricing");
  const fmt = useFormatters();
  const [ownPlanId, setOwnPlanId] = useState(DEFAULT_PHONE_PLAN_ID);
  const selectedPlanId = sharedPlanId ?? ownPlanId;
  const onSelectPlan = onSharedSelect ?? setOwnPlanId;
  // Resolved from the same admin-editable settings the API enforces against,
  // falling back to the shipped catalog until the fetch lands.
  const sections = buildSections(usePlanLimits(), { t, fmt });
  const planNames = PLANS.map((p) => ({
    id: p.id,
    name: p.name,
  }));
  const selectedIndex = Math.max(
    0,
    PLANS.findIndex((p) => p.id === selectedPlanId),
  );

  return (
    <section id="compare" className="tile-alt scroll-mt-20">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-20">
        <div className="mb-6 sm:mb-8 max-w-xl">
          {/* The hint is the heading's sibling, not its child, so the
              heading's accessible name stays "Line by line". */}
          <div className="flex items-center gap-2 mb-2">
            <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight text-balance">
              {t("lineByLine")}
            </h2>
            <InfoHint label={t("aboutLimits")} size="lg" align="start">
              {t("limitsHint")}
            </InfoHint>
          </div>
          <p className="text-sm text-muted-foreground leading-relaxed">
            {t("limitsLead")}
          </p>
        </div>

        {/* A phone cannot hold five columns without sliding sideways, and a
            value scrolled out of view is a value nobody reads. So it gets one
            plan at a time, picked with the same switcher as the rail, and the
            table below is for sm and up. Every value is in both. */}
        <PlanSwitcher
          label={t("planCompared")}
          plans={planNames}
          value={PLANS[selectedIndex].id}
          onChange={onSelectPlan}
          className="mb-3"
        />
        <div className="sm:hidden overflow-hidden rounded-xl border border-border bg-card">
          {sections.map((section) => (
            <section key={section.title} aria-label={section.title}>
              <h3
                className={cn(
                  "px-4 py-2 text-xs font-semibold text-muted-foreground",
                  GROUP_TINT,
                )}
              >
                {section.title}
              </h3>
              <dl>
                {section.rows.map((row) => {
                  const { text, tone } = phoneValue(
                    row.values[selectedIndex],
                    t,
                  );
                  return (
                    <div
                      key={row.label}
                      className="flex items-baseline justify-between gap-4 border-t border-border/40 px-4 py-3 text-sm"
                    >
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd
                        className={cn(
                          "shrink-0 text-right font-medium tabular-nums",
                          tone,
                        )}
                      >
                        {text}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          ))}
        </div>

        <div
          // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a scroll container has to take focus to be scrolled from the keyboard
          tabIndex={0}
          role="region"
          aria-label={t("limitsCompared")}
          className={cn(
            "relative overflow-x-auto rounded-xl border border-border bg-card max-sm:hidden",
            // Inset, so the ring is not clipped by the rounded overflow box.
            "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
          )}
        >
          <table className="w-full text-sm min-w-[560px] border-collapse">
            <caption className="sr-only">{t("limitsCompared")}</caption>
            <thead>
              <tr className={cn("border-b border-border/50", HEAD_TINT)}>
                <th
                  scope="col"
                  className="text-left px-5 py-3.5 font-medium text-muted-foreground w-[40%]"
                >
                  {t("colLimit")}
                </th>
                {planNames.map((p) => (
                  <th
                    key={p.id}
                    scope="col"
                    className="px-4 py-3.5 font-semibold text-center text-foreground"
                  >
                    {p.name}
                  </th>
                ))}
              </tr>
            </thead>
            {sections.map((section) => (
              <tbody key={section.title}>
                <tr className={cn("border-b border-border/40", GROUP_TINT)}>
                  <th
                    scope="colgroup"
                    colSpan={PLANS.length + 1}
                    className="px-5 py-2 text-left text-xs font-semibold text-muted-foreground"
                  >
                    {section.title}
                  </th>
                </tr>
                {section.rows.map((row) => (
                  <tr
                    key={row.label}
                    className={cn(
                      "border-b border-border/40 last:border-0 bg-card transition-colors",
                      ROW_HOVER_TINT,
                    )}
                  >
                    <th
                      scope="row"
                      className="px-5 py-3 text-muted-foreground font-normal text-left"
                    >
                      {row.label}
                    </th>
                    {row.values.map((v, j) => (
                      <td
                        key={j}
                        className="px-4 py-3 text-center text-foreground"
                      >
                        <Cell value={v} label={row.label} />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </div>
    </section>
  );
}
