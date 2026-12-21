"use client";

import { Crown, Zap, Check } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Badge } from "@/components/ui/badge";
import Link from "next/link";
import {
  ROUTES,
  AI_USAGE_WINDOW_HOURS,
  BILLING_ENABLED,
} from "@/lib/config/client-constants";
import { cadenceLabel, historyLabel } from "@/components/pricing/plan-words";
import { PLANS, type PlanId } from "@/lib/billing/catalog";
import { usePlanLimits } from "@/lib/hooks/use-plan-limits";

/** The translator for the `modals` messages, as useTranslations hands it back. */
type ModalsT = ReturnType<typeof useTranslations>;

export interface PremiumFeature {
  id: string;
  /** English, for a feature the catalog has no words for. A known id is read
   *  from `features.<id>` in the messages instead. */
  name: string;
  description: string;
  requiredPlan: Exclude<PlanId, "free">;
}

// Define all premium features in one place. The words a reader sees are in
// the `modals` messages under features.<id>; these are the English source.
export const PREMIUM_FEATURES: Record<string, PremiumFeature> = {
  scan_limit: {
    id: "scan_limit",
    name: "Daily Scan Limit Reached",
    // The modal writes the real sentence from the plan the person is on
    // (scanLimitDescription). This is the free plan's version, and what a
    // caller that has no plan to hand gets.
    description:
      "You've used all your free scans for today. Upgrade to get more daily scans and keep your security monitoring running.",
    requiredPlan: "pro",
  },
  dns_refetch: {
    id: "dns_refetch",
    name: "DNS Re-fetch",
    description:
      "Re-fetch DNS records during scans to get the most up-to-date information about your domain's DNS configuration.",
    requiredPlan: "pro",
  },
  port_refetch: {
    id: "port_refetch",
    name: "Port Re-scan",
    description:
      "Re-run the curated port and service sweep on demand to see the latest open ports for this host.",
    requiredPlan: "pro",
  },
  screenshot_recapture: {
    id: "screenshot_recapture",
    name: "Screenshot Re-capture",
    description:
      "Capture a fresh page screenshot on demand so the report reflects how the site looks right now.",
    requiredPlan: "pro",
  },
  subdomain_discovery: {
    id: "subdomain_discovery",
    name: "Subdomain Discovery",
    description:
      "Discover subdomains for this host and scan the ones you choose, expanding coverage beyond the entry URL.",
    requiredPlan: "pro",
  },
};

// Derive plan labels, prices, and limits from centralized plans config
// The plan's name, as the pricing page and checkout print it.
const PLAN_LABELS: Record<string, string> = Object.fromEntries(
  PLANS.map((p) => [p.id, p.name]),
);

const PLAN_PRICES: Record<string, number> = Object.fromEntries(
  PLANS.map((p) => [p.id, p.priceInCents / 100]),
);

// Cheapest first, the order PLANS is written in.
const PLAN_ORDER: string[] = PLANS.map((p) => p.id);

type PaidPlanId = PremiumFeature["requiredPlan"];

/**
 * The plan to offer: the first one above what the person is on that also
 * satisfies the feature. A Pro subscriber who hits the scan limit is offered
 * Team rather than Pro again, and a free account that taps a Pro-only feature
 * is offered Pro rather than the cheaper tier that would not unlock it. Null
 * on the top plan, where there is nothing left to sell.
 */
export function upgradeTarget(
  currentPlan: string,
  requiredPlan: PaidPlanId,
): PaidPlanId | null {
  const current = Math.max(PLAN_ORDER.indexOf(currentPlan), 0);
  const required = PLAN_ORDER.indexOf(requiredPlan);
  const next = PLAN_ORDER.find((_, i) => i > current && i >= required);
  return (next as PaidPlanId | undefined) ?? null;
}

/**
 * What the scan-limit modal says. It used to tell every plan "you've used all
 * your free scans" and offer the cheapest plan, so a paying Pro subscriber was told their
 * paid scans were free and pointed at a cheaper plan. "Free" now appears only
 * for the free plan, the plan offered is the one above the current one, and
 * the top plan, which has none, is told when the limit resets.
 */
export function scanLimitDescription(
  currentPlan: string,
  dailyScans: number,
  target: { name: string; dailyScans: number } | null,
  t: ModalsT,
): string {
  if (currentPlan === "free") return t("features.scan_limit.description");
  if (!target) return t("scanLimitUsed", { scans: dailyScans });
  return t("scanLimitUsedTarget", {
    scans: dailyScans,
    plan: target.name,
    raised: target.dailyScans,
  });
}

interface PremiumUpgradeModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  feature: PremiumFeature;
  currentPlan?: string;
}

export function PremiumUpgradeModal({
  open,
  onOpenChange,
  feature,
  currentPlan = "free",
}: PremiumUpgradeModalProps) {
  // This modal only exists to sell an upgrade, so on a self-hosted deployment
  // with billing switched off there is nothing for it to say.
  if (!BILLING_ENABLED) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* The banded shell: the benefit list grows with the plan, and "Upgrade"
          is the whole point of the modal, so it stays pinned in the footer
          rather than scrolling away under a long list. */}
      <DialogContent variant="shell" size="sm">
        {/* A component of its own so the plan-limits request belongs to the
            open dialog: Radix mounts its content only while open. The hook
            used to sit in this shell, which every re-runnable result panel
            mounts closed, so one scan result sent four to six identical
            requests for a modal nobody had opened. */}
        <PremiumUpgradeBody
          feature={feature}
          currentPlan={currentPlan}
          onClose={() => onOpenChange(false)}
        />
      </DialogContent>
    </Dialog>
  );
}

function PremiumUpgradeBody({
  feature,
  currentPlan,
  onClose,
}: {
  feature: PremiumFeature;
  currentPlan: string;
  onClose: () => void;
}) {
  // Every number below is resolved from the settings the API enforces against
  // rather than the catalog copy compiled into this bundle, so an admin who
  // raises a quota is not left selling the old one (AUDIT-011#drift-10). The
  // webhook and team-member lines were plain strings ("1 webhook alert",
  // "Teams, up to 3 members", "Unlimited webhooks and scheduled scans") that
  // could not track any change at all, in config or catalog.
  const planLimits = usePlanLimits();
  const t = useTranslations("modals");
  // The cadence and history words are the pricing page's, so a plan reads the
  // same in the modal and on /pricing in every language.
  const tp = useTranslations("pricing");

  const isScanLimit = feature.id === "scan_limit";
  const targetPlan = upgradeTarget(currentPlan, feature.requiredPlan);
  const targetLabel = targetPlan ? PLAN_LABELS[targetPlan] : null;

  // AI finding verification only: chat and AI scan summaries are free and
  // unmetered on every plan, so they are not listed here.
  const aiLine = (tokens: number) =>
    t("benefitAi", { tokens, hours: AI_USAGE_WINDOW_HOURS });

  const getPlanBenefits = (planId: PaidPlanId): string[] => {
    const limits = planLimits[planId];
    // Scans a day are an abuse limit, so they are only a selling point to
    // someone who has just run into theirs.
    const scans = isScanLimit
      ? [t("benefitScansPerDay", { count: limits.dailyScans })]
      : [];
    const monitored = t("benefitMonitored", {
      count: limits.scheduledScans,
      cadence: cadenceLabel(limits.scheduleMinIntervalHours, tp),
    });
    const history =
      limits.historyRetentionDays === -1
        ? []
        : [
            t("benefitHistory", {
              span: historyLabel(limits.historyRetentionDays, tp),
            }),
          ];

    if (planId === "pro") {
      return [
        ...scans,
        monitored,
        ...history,
        t("benefitChatAlerts"),
        t("benefitShareBadge"),
        aiLine(limits.aiTokensPerWindow),
      ];
    } else if (planId === "team") {
      return [
        ...scans,
        monitored,
        ...history,
        t("benefitTeams", { count: limits.teamMembers }),
        t("benefitCompliance"),
        t("benefitAllPro"),
      ];
    } else if (planId === "business") {
      return [
        ...scans,
        monitored,
        ...history,
        t("benefitTeams", { count: limits.teamMembers }),
        t("benefitApi", { count: limits.apiRequestsPerDay }),
        t("benefitAllTeam"),
      ];
    }
    return [];
  };

  const knownFeature = t.has(`features.${feature.id}.name`);
  const featureName = knownFeature
    ? t(`features.${feature.id}.name`)
    : feature.name;

  const description = isScanLimit
    ? scanLimitDescription(
        currentPlan,
        planLimits[currentPlan as PlanId]?.dailyScans ?? 0,
        targetPlan
          ? {
              name: PLAN_LABELS[targetPlan],
              dailyScans: planLimits[targetPlan].dailyScans,
            }
          : null,
        t,
      )
    : knownFeature
      ? t(`features.${feature.id}.description`)
      : feature.description;

  return (
    <>
      <DialogHeader>
        <div className="flex items-center gap-3">
          <div className="flex items-center justify-center w-10 h-10 rounded-full bg-primary/10">
            <Crown className="h-5 w-5 text-primary" aria-hidden="true" />
          </div>
          <Badge variant="secondary" className="gap-1">
            <Zap className="h-3 w-3" aria-hidden="true" />
            {isScanLimit ? t("badgeDailyLimit") : t("badgePremium")}
          </Badge>
        </div>
        <DialogTitle>{featureName}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
      </DialogHeader>

      {targetPlan && (
        <DialogBody className="space-y-4">
          <div className="rounded-lg border border-border bg-muted/30 p-4">
            <div className="flex items-center justify-between mb-3">
              <span className="font-medium">
                {t("planName", { plan: targetLabel ?? "" })}
              </span>
              <div className="text-right">
                {t.rich("pricePerMonth", {
                  price: PLAN_PRICES[targetPlan],
                  amount: (chunks) => (
                    <span className="text-2xl font-bold">{chunks}</span>
                  ),
                  unit: (chunks) => (
                    <span className="text-muted-foreground">{chunks}</span>
                  ),
                })}
              </div>
            </div>
            <ul className="space-y-2">
              {getPlanBenefits(targetPlan).map((benefit, i) => (
                <li key={i} className="flex items-center gap-2 text-sm">
                  <Check
                    className="h-4 w-4 text-primary shrink-0"
                    aria-hidden="true"
                  />
                  <span>{benefit}</span>
                </li>
              ))}
            </ul>
          </div>

          <p className="text-xs text-muted-foreground text-center">
            {isScanLimit
              ? t("upgradeForScans", { plan: targetLabel ?? "" })
              : t("upgradeToUnlock", { plan: targetLabel ?? "" })}
          </p>
        </DialogBody>
      )}

      <DialogFooter>
        <Button variant="ghost" onClick={onClose}>
          {targetPlan ? t("maybeLater") : t("close")}
        </Button>
        {targetPlan && (
          <Button asChild>
            <Link href={ROUTES.PRICING}>
              <Crown className="h-4 w-4 mr-2" aria-hidden="true" />
              {t("upgradeTo", { plan: targetLabel ?? "" })}
            </Link>
          </Button>
        )}
      </DialogFooter>
    </>
  );
}

// Hook to check if user has access to a premium feature
export function hasFeatureAccess(
  userPlan: string,
  requiredPlan: string,
): boolean {
  const planHierarchy: string[] = PLANS.map((p) => p.id);
  const userPlanIndex = planHierarchy.indexOf(userPlan);
  const requiredPlanIndex = planHierarchy.indexOf(requiredPlan);
  return userPlanIndex >= requiredPlanIndex;
}
