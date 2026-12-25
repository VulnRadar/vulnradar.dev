"use client";

import { useState, useEffect, useRef } from "react";
import { PlanChangeNotice } from "@/components/billing/plan-change-notice";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import {
  Zap,
  RefreshCw,
  AlertTriangle,
  CreditCard,
  Users,
  Gift,
  TrendingUp,
  Loader2,
  XCircle,
  Eye,
  EyeOff,
  Lock,
  Sparkles,
  ExternalLink,
  Monitor,
  Check,
} from "lucide-react";
import { FaGithub } from "react-icons/fa";
import { cn } from "@/lib/ui/utils";
import {
  API,
  ROUTES,
  BILLING_ENABLED,
  APP_NAME,
} from "@/lib/config/client-constants";
import { refreshAuthCache } from "@/components/providers/auth-provider";
import { getPaidPlans, getPlanById, type PlanId } from "@/lib/billing/catalog";
import { createBillingPortalSession } from "@/app/actions/stripe";
import { useFormatters } from "@/lib/i18n/hooks";
import { usePlanLimits } from "@/lib/hooks/use-plan-limits";
import type { ProfileTabProps, BillingInfo } from "../types";
import {
  BillingVerificationModal,
  type SensitiveBillingData,
} from "../modals/billing-verification-modal";
import { ModalShell } from "@/components/ui/modal-shell";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useConfirm } from "@/components/shared/use-confirm";
import { removeQueryParam } from "@/lib/ui/url-state";
import { ReferralEntryLine } from "@/components/referrals/referral-entry-line";

/** The plan the list marks as the one most people pick. */
const FEATURED_PLAN: PlanId = "pro";

/** Whole minutes, one decimal only when there's a fractional remainder worth
 *  showing (e.g. "1.5 min" for 90s, but "3 min" for 180s, not "3.0 min"). */
function formatMinutes(seconds: number, locale: string): string {
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(
    Math.round((seconds / 60) * 10) / 10,
  );
}

export function ProfileBillingTab({
  user,
  onTabChange,
  setError,
  setSuccess,
  preloadedBillingInfo,
}: ProfileTabProps) {
  const t = useTranslations("profile.billing");
  const tp = useTranslations("pricing");
  const planLimits = usePlanLimits();
  const locale = useLocale();
  const fmt = useFormatters();
  const d = (value: string | null | undefined) => fmt.date(value) ?? "";
  const money = (amount: number, currency = "usd", digits?: number) =>
    fmt.number(amount, {
      style: "currency",
      currency,
      maximumFractionDigits: digits,
    }) ?? String(amount);
  const count = (value: number) => fmt.number(value) ?? String(value);
  const minutes = (seconds: number) => formatMinutes(seconds, locale);
  const longDateTime = (value: string) =>
    new Date(value).toLocaleString(locale, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZoneName: "short",
    });
  // An interval Stripe may add one day: a unit this catalog lacks prints as the
  // raw word, which reads as English but never as a missing key.
  const intervalText = (interval: string | null, n: number | null) => {
    const unit = interval ?? "";
    const times = n ?? 1;
    if (!t.has(`interval.${unit}`)) {
      return times === 1 ? unit : `${times} ${unit}`;
    }
    return times === 1
      ? t(`interval.${unit}`)
      : t(`intervalCount.${unit}`, { count: times });
  };
  const renewsText = (interval: string | null, n: number | null) => {
    const unit = interval ?? "";
    const times = n ?? 1;
    if (!t.has(`renewsEach.${unit}`)) return unit;
    return times > 1
      ? t(`renewsEvery.${unit}`, { count: times })
      : t(`renewsEach.${unit}`);
  };
  const statusText = (status: string) =>
    t.has(`status.${status}`)
      ? t(`status.${status}`)
      : status.charAt(0).toUpperCase() + status.slice(1);
  const strong = (chunks: React.ReactNode) => (
    <span className="font-semibold">{chunks}</span>
  );
  // Use preloaded data if available
  const [billingInfo, setBillingInfo] = useState<BillingInfo | null>(
    preloadedBillingInfo ?? null,
  );
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const [cancelType, setCancelType] = useState<"period_end" | "immediate">(
    "period_end",
  );

  const [cancelingSubscription, setCancelingSubscription] = useState(false);
  const [reactivatingSubscription, setReactivatingSubscription] =
    useState(false);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [showVerificationModal, setShowVerificationModal] = useState(false);
  const [sensitiveInfoVisible, setSensitiveInfoVisible] = useState(false);
  const [sensitiveData, setSensitiveData] =
    useState<SensitiveBillingData | null>(null);
  const [reloadingBilling, setReloadingBilling] = useState(false);
  const { confirm, confirmDialog } = useConfirm();
  // The reminder links here with ?cancel=1 (TR6). It opens the confirm once,
  // and only for a trial that can still be cancelled.
  const cancelLinkHandled = useRef(false);

  // Update state when preloaded data changes
  useEffect(() => {
    if (preloadedBillingInfo) {
      // oxlint-disable-next-line react/set-state-in-effect -- syncs local billingInfo state from the preloadedBillingInfo prop whenever the parent refreshes it
      setBillingInfo(preloadedBillingInfo);
    }
  }, [preloadedBillingInfo]);

  // The parent preloads billing once, on mount, and has no way to retry a
  // single section, so the retry lives here and writes straight into this
  // tab's own state.
  async function handleReloadBilling() {
    setReloadingBilling(true);
    setError(null);
    try {
      const res = await fetch(API.BILLING);
      if (!res.ok) {
        setError(t("reloadFailed"));
        return;
      }
      setBillingInfo(await res.json());
    } catch {
      setError(t("reloadFailed"));
    } finally {
      setReloadingBilling(false);
    }
  }

  async function handleCancelSubscription(immediate: boolean) {
    setCancelingSubscription(true);
    try {
      const res = await fetch(API.SUBSCRIPTION_CANCEL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ immediate }),
      });
      // A proxy error page is not JSON; it is still the server refusing.
      const data: { error?: string } = await res.json().catch(() => ({}));
      if (res.ok) {
        if (immediate) {
          const gift = billingInfo?.giftedSubscription;
          setBillingInfo((prev) =>
            prev
              ? {
                  ...prev,
                  plan: prev.giftedSubscription?.plan ?? "free",
                  subscription: null,
                }
              : prev,
          );
          setSuccess(
            gift
              ? t("canceledGifted", { date: d(gift.expiresAt) })
              : t("canceledFree"),
          );
        } else {
          setBillingInfo((prev) =>
            prev?.subscription
              ? {
                  ...prev,
                  subscription: {
                    ...prev.subscription,
                    cancelAtPeriodEnd: true,
                  },
                }
              : prev,
          );
          setSuccess(t("cancelAtPeriodEndDone"));
        }
        // plan and subscriptionStatus are both part of MeResponse -- the
        // app-wide useAuth() cache needs telling too, not just this tab's
        // own billingInfo state, or a just-canceled plan stays visible
        // elsewhere (paywalls, nav, dashboard) for a whole
        // AUTH_CACHE_DEDUPE_MS window (auth-provider.tsx).
        refreshAuthCache();
        setShowCancelDialog(false);
      } else {
        const detail = typeof data.error === "string" ? data.error.trim() : "";
        setError(
          detail ? t("cancelRefused", { detail }) : t("cancelRefusedGeneric"),
        );
      }
    } catch {
      setError(t("cancelNetwork"));
    } finally {
      setCancelingSubscription(false);
    }
  }

  /**
   * Cancels a trial at its end through the same route as any cancel: access
   * stays to the trial end and nothing is charged. Throws, so the confirm
   * dialog stays open with the reason when it does not go through.
   */
  async function cancelTrial() {
    let res: Response;
    try {
      res = await fetch(API.SUBSCRIPTION_CANCEL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ immediate: false }),
      });
    } catch {
      throw new Error(t("cancelNetwork"));
    }
    const data: { error?: string } = await res.json().catch(() => ({}));
    if (!res.ok) {
      const detail = typeof data.error === "string" ? data.error.trim() : "";
      throw new Error(
        detail ? t("cancelRefused", { detail }) : t("cancelRefusedGeneric"),
      );
    }
    setBillingInfo((prev) =>
      prev?.subscription
        ? {
            ...prev,
            subscription: { ...prev.subscription, cancelAtPeriodEnd: true },
          }
        : prev,
    );
    setSuccess(t("trialCanceledDone"));
    refreshAuthCache();
  }

  const trialSubscription =
    billingInfo?.subscription?.status === "trialing"
      ? billingInfo.subscription
      : null;

  function askCancelTrial() {
    const planName = getPlanById(billingInfo?.plan ?? "")?.name;
    confirm({
      title: t("trialCancelTitle"),
      description: t("trialCancelBody", {
        plan: planName ?? "",
        date: d(trialSubscription?.currentPeriodEnd),
      }),
      confirmLabel: t("trialCancelConfirm"),
      cancelLabel: t("trialCancelKeep"),
      danger: true,
      onConfirm: cancelTrial,
    });
  }

  useEffect(() => {
    if (cancelLinkHandled.current) return;
    if (!trialSubscription || trialSubscription.cancelAtPeriodEnd) return;
    if (new URLSearchParams(window.location.search).get("cancel") !== "1") {
      return;
    }
    cancelLinkHandled.current = true;
    // Dropped from the URL so a remount or a reload does not ask again.
    removeQueryParam("cancel", { replace: true });
    askCancelTrial();
    // askCancelTrial reads the latest render's billing state; the ref makes this one-shot.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [trialSubscription]);

  async function handleOpenBillingPortal() {
    setOpeningPortal(true);
    try {
      const { url } = await createBillingPortalSession();
      window.location.href = url;
    } catch {
      // Deliberately does NOT render err.message. createBillingPortalSession
      // is a "use server" action, and Next redacts a thrown server-action
      // error in a production build, so err.message on the client is the
      // framework's own paragraph about the message being omitted and a
      // digest being included. Showing that to someone whose billing action
      // just failed reads as the product being broken with their money in
      // it. The real message is in the server logs under that digest.
      setError(t("portalFailed"));
      setOpeningPortal(false);
    }
    // No finally: a successful call navigates away immediately, so leaving
    // openingPortal true keeps the button in its loading state for the
    // brief moment before the redirect actually happens instead of
    // flashing back to normal first.
  }

  async function handleReactivateSubscription() {
    setReactivatingSubscription(true);
    try {
      const res = await fetch(API.SUBSCRIPTION_REACTIVATE, {
        method: "POST",
      });
      const data = await res.json();
      if (res.ok) {
        setBillingInfo((prev) =>
          prev?.subscription
            ? {
                ...prev,
                subscription: {
                  ...prev.subscription,
                  cancelAtPeriodEnd: false,
                },
              }
            : prev,
        );
        // subscriptionStatus is part of MeResponse -- see the matching note
        // in handleCancelSubscription above.
        refreshAuthCache();
        setSuccess(t("reactivated"));
      } else {
        setError(data.error || t("reactivateFailed"));
      }
    } catch {
      setError(t("reactivateFailed"));
    } finally {
      setReactivatingSubscription(false);
    }
  }

  if (!BILLING_ENABLED) {
    return (
      <div className="rounded-xl border border-border bg-card p-5 sm:p-6">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("offTitle")}
        </h2>
        <p className="text-sm text-muted-foreground mt-2 max-w-prose leading-relaxed">
          {t("offBody", { app: APP_NAME })}
        </p>
      </div>
    );
  }

  // The parent renders its own full-page skeleton until every preload has
  // settled and only sets billingInfo when GET /billing succeeded, so a null
  // here means the request failed, not that it is still in flight. All four
  // panels below fell through to their skeleton branch in that case, which
  // spins forever: an honest-looking load that never finishes, on the one
  // tab that is about money. A failure gets said out loud, with the one
  // action that can fix it.
  if (!billingInfo) {
    return (
      <div
        role="alert"
        className="rounded-xl border border-border bg-card p-5 sm:p-6 flex flex-col gap-4"
      >
        <div className="flex items-start gap-3">
          <LeadingIcon
            icon={AlertTriangle}
            line="relaxed"
            className="text-destructive"
          />
          <div className="min-w-0">
            <p className="text-sm font-semibold text-foreground">
              {t("loadFailedTitle")}
            </p>
            <p className="text-sm text-muted-foreground mt-1 max-w-prose leading-relaxed">
              {t("loadFailedBody")}
            </p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            onClick={handleReloadBilling}
            disabled={reloadingBilling}
            className="gap-2"
          >
            {reloadingBilling ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : (
              <RefreshCw className="h-4 w-4" aria-hidden="true" />
            )}
            {reloadingBilling ? t("loading") : t("tryAgain")}
          </Button>
        </div>
      </div>
    );
  }

  /**
   * The plan's display name, from the same catalog the pricing page, the
   * Stripe webhook emails and the admin billing overview all name plans with.
   * Falls back to the raw id only for a plan the catalog does not know, which
   * is better than the blank line this headline used to be.
   */
  const planLabel = getPlanById(billingInfo.plan)?.name ?? billingInfo.plan;
  const onFreePlan = billingInfo.plan === "free";
  const lastPaymentPaid =
    billingInfo.subscription?.lastPaymentStatus === "paid";
  const currentPlanScans =
    billingInfo.limits[billingInfo.plan as keyof typeof billingInfo.limits] ||
    billingInfo.limits.free;

  return (
    <div className="flex flex-col gap-8">
      <PlanChangeNotice />
      {/* Plan, first.
          This section used to sit last, below four usage meters that ran to
          roughly 700 lines of markup. What plan you are on, when it renews,
          and how to change or cancel it is the reason anyone opens the
          Billing tab, so "Cancel subscription" was several screens below the
          fold on the page that charges people money. The usage meters read
          better after it anyway: they are a consequence of the plan. */}
      <section data-skeleton-section="plan">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("planTitle")}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("planDescription")}
          </p>
        </div>
        <Card className="rounded-xl border border-border bg-card">
          <CardContent className="pt-6 flex flex-col gap-4">
            <div className="flex items-center justify-between gap-3 p-4 rounded-lg bg-secondary/50 border border-border">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={cn(
                    "flex items-center justify-center h-10 w-10 rounded-lg shrink-0",
                    onFreePlan
                      ? "bg-muted"
                      : "bg-primary/10 border border-primary/20",
                  )}
                >
                  {onFreePlan ? (
                    <Users className="h-5 w-5 text-muted-foreground" />
                  ) : (
                    <Zap className="h-5 w-5 text-primary" />
                  )}
                </div>
                <div className="min-w-0">
                  {/* Same reasoning as the line under it: a plan name is
                          one of our own words, not something the account
                          typed, so the row is sized to print it. With the
                          40px icon and the status badge taking their width
                          first, a 320px phone left about 130px here and
                          "Professional" clipped. */}
                  {/* planLabel is derived from `plan` through the catalog,
                          never read from a `planName` field: GET
                          /api/v3/billing has never returned one (only the
                          email-code-gated /billing/verify does), so this
                          headline was an empty paragraph for every account,
                          paid or not. */}
                  <p className="font-semibold text-foreground">{planLabel}</p>
                  {/* A number and our own unit. "25 scans/day" should
                          wrap, never clip to "25 scans/d...". */}
                  <p className="text-sm text-muted-foreground">
                    {currentPlanScans === -1
                      ? t("unlimitedScans")
                      : t("scansPerDay", { count: currentPlanScans })}
                  </p>
                </div>
              </div>
              {billingInfo.subscription?.status && (
                <Badge
                  className={cn(
                    "shrink-0",
                    billingInfo.subscription.cancelAtPeriodEnd
                      ? "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/25"
                      : billingInfo.subscription.status === "active"
                        ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/25"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  {billingInfo.subscription.cancelAtPeriodEnd
                    ? t("canceling")
                    : trialSubscription
                      ? t("trial")
                      : statusText(billingInfo.subscription.status)}
                </Badge>
              )}
            </div>

            {/* Subscription details for paid Stripe plans. Shown beside a
                gift, never hidden by one: a gift does not stop the charge,
                and hiding this left a paying customer with no in-product way
                to see or end the subscription they were still billed for. */}
            {billingInfo.subscription && (
              <div className="flex flex-col gap-3 p-4 rounded-lg border border-border">
                {trialSubscription &&
                  !trialSubscription.cancelAtPeriodEnd &&
                  trialSubscription.currentPeriodEnd && (
                    <p
                      data-qa="trial-state"
                      className="text-sm font-medium text-foreground"
                    >
                      {trialSubscription.priceAmount
                        ? t("trialFreeUntil", {
                            date: d(trialSubscription.currentPeriodEnd),
                            price: t("amountPer", {
                              amount: money(
                                trialSubscription.priceAmount,
                                trialSubscription.priceCurrency || "usd",
                                2,
                              ),
                              interval: intervalText(
                                trialSubscription.priceInterval,
                                trialSubscription.priceIntervalCount,
                              ),
                            }),
                            billed: t(
                              trialSubscription.priceInterval === "year"
                                ? "trialBilledYearly"
                                : "trialBilledMonthly",
                            ),
                          })
                        : t("trialFreeUntilNoPrice", {
                            date: d(trialSubscription.currentPeriodEnd),
                          })}
                    </p>
                  )}

                {trialSubscription &&
                  !trialSubscription.cancelAtPeriodEnd &&
                  trialSubscription.cardLast4 && (
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">
                        {t("trialCardCharged")}
                      </span>
                      <span className="text-sm font-medium text-foreground">
                        {t("trialCardValue", {
                          brand: trialSubscription.cardBrand ?? "",
                          last4: trialSubscription.cardLast4,
                        })}
                      </span>
                    </div>
                  )}

                {/* Price and billing interval */}
                {billingInfo.subscription.priceAmount && (
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">
                      {t("billingAmount")}
                    </span>
                    <span className="text-sm font-medium text-foreground">
                      {t("amountPer", {
                        amount: money(
                          billingInfo.subscription.priceAmount,
                          billingInfo.subscription.priceCurrency || "usd",
                        ),
                        interval: intervalText(
                          billingInfo.subscription.priceInterval,
                          billingInfo.subscription.priceIntervalCount,
                        ),
                      })}
                    </span>
                  </div>
                )}

                {/* Next billing date */}
                {billingInfo.subscription.nextBillingDate &&
                  !billingInfo.subscription.cancelAtPeriodEnd && (
                    <div className="flex items-center justify-between">
                      <span className="text-sm text-muted-foreground">
                        {t("nextBillingDate")}
                      </span>
                      <span className="text-sm font-medium text-foreground">
                        {d(billingInfo.subscription.nextBillingDate)}
                      </span>
                    </div>
                  )}

                {/* Last payment info */}
                {billingInfo.subscription.lastPaymentDate && (
                  <div className="flex items-center justify-between">
                    <span className="text-sm text-muted-foreground">
                      {t("lastPayment")}
                    </span>
                    <span className="text-sm font-medium text-foreground">
                      {billingInfo.subscription.lastPaymentAmount
                        ? t("lastPaymentOn", {
                            amount: money(
                              billingInfo.subscription.lastPaymentAmount,
                              billingInfo.subscription.priceCurrency || "usd",
                            ),
                            date: d(billingInfo.subscription.lastPaymentDate),
                          })
                        : t("lastPaymentDateOnly", {
                            date: d(billingInfo.subscription.lastPaymentDate),
                          })}
                      {lastPaymentPaid && (
                        <Badge className="ml-2 bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/25 text-xs">
                          {t("paid")}
                        </Badge>
                      )}
                    </span>
                  </div>
                )}

                {billingInfo.subscription.cancelAtPeriodEnd && (
                  <InlineAlert tone="warning" live="off" className="mt-2">
                    {trialSubscription?.currentPeriodEnd
                      ? t("trialCanceled", {
                          plan: planLabel,
                          date: d(trialSubscription.currentPeriodEnd),
                        })
                      : billingInfo.subscription.currentPeriodEnd
                        ? t("endsOn", {
                            date: d(billingInfo.subscription.currentPeriodEnd),
                          })
                        : t("endsOnPeriod")}
                  </InlineAlert>
                )}
              </div>
            )}

            {/* Reveal Sensitive Billing Information */}
            {billingInfo.subscription && (
              <div className="flex flex-col gap-3 p-4 rounded-lg border border-border bg-background/50 mt-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Lock className="h-4 w-4 text-muted-foreground" />
                    <span className="text-sm font-medium text-foreground">
                      {t("sensitiveTitle")}
                    </span>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (sensitiveInfoVisible) {
                        setSensitiveInfoVisible(false);
                        setSensitiveData(null);
                      } else {
                        setShowVerificationModal(true);
                      }
                    }}
                    data-qa="billing-verify"
                    className="text-xs gap-1"
                  >
                    {sensitiveInfoVisible ? (
                      <>
                        <EyeOff className="h-4 w-4" />
                        {t("hide")}
                      </>
                    ) : (
                      <>
                        <Eye className="h-4 w-4" />
                        {t("reveal")}
                      </>
                    )}
                  </Button>
                </div>

                {sensitiveInfoVisible && sensitiveData ? (
                  <div className="space-y-4 pt-3 border-t border-border">
                    {/* Payment Method Section */}
                    {sensitiveData.paymentMethod && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                          {t("paymentMethod")}
                        </h3>
                        <div className="bg-muted/30 rounded-lg p-3 space-y-2">
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">
                              {t("card")}
                            </span>
                            <span className="font-mono text-foreground flex items-center gap-2">
                              <CreditCard className="h-4 w-4" />
                              <span className="capitalize">
                                {sensitiveData.paymentMethod.cardBrand}
                              </span>{" "}
                              •••• {sensitiveData.paymentMethod.cardLast4}
                            </span>
                          </div>
                          {sensitiveData.paymentMethod.cardExpMonth &&
                            sensitiveData.paymentMethod.cardExpYear && (
                              <div className="flex items-center justify-between text-sm">
                                <span className="text-muted-foreground">
                                  {t("expires")}
                                </span>
                                <span className="font-mono text-foreground">
                                  {sensitiveData.paymentMethod.cardExpMonth
                                    .toString()
                                    .padStart(2, "0")}
                                  /
                                  {sensitiveData.paymentMethod.cardExpYear
                                    .toString()
                                    .slice(-2)}
                                </span>
                              </div>
                            )}
                          {sensitiveData.paymentMethod.billingEmail && (
                            <div className="flex items-center justify-between gap-2 text-sm">
                              <span className="text-muted-foreground shrink-0">
                                {t("billingEmail")}
                              </span>
                              <span className="text-foreground text-xs font-mono truncate min-w-0">
                                {sensitiveData.paymentMethod.billingEmail}
                              </span>
                            </div>
                          )}
                          {sensitiveData.paymentMethod.cardSupports3dSecure && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">
                                {t("security")}
                              </span>
                              <span className="text-foreground inline-flex items-center gap-1">
                                <Check
                                  className="h-3.5 w-3.5 text-[hsl(var(--success))]"
                                  aria-hidden="true"
                                />
                                {t("threeDSecure")}
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Subscription Details Section */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                        {t("subscriptionInfo")}
                      </h3>
                      <div className="bg-muted/30 rounded-lg p-3 space-y-2">
                        {sensitiveData.created && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">
                              {t("created")}
                            </span>
                            <span className="text-foreground">
                              {d(sensitiveData.created)}
                            </span>
                          </div>
                        )}
                        {sensitiveData.currentPeriodEnd && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">
                              {t("periodEnds")}
                            </span>
                            <span className="text-foreground">
                              {d(sensitiveData.currentPeriodEnd)}
                            </span>
                          </div>
                        )}
                        {sensitiveData.hasTrialPeriod && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">
                              {t("trial")}
                            </span>
                            <span className="text-foreground inline-flex items-center gap-1">
                              {sensitiveData.isOnTrial ? (
                                <>
                                  <Check
                                    className="h-3.5 w-3.5 text-[hsl(var(--success))]"
                                    aria-hidden="true"
                                  />
                                  {t("trialActive")}
                                </>
                              ) : (
                                t("trialEnded")
                              )}
                            </span>
                          </div>
                        )}
                        {sensitiveData.billingInterval && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">
                              {t("renews")}
                            </span>
                            <span className="text-foreground">
                              {renewsText(
                                sensitiveData.billingInterval,
                                sensitiveData.billingIntervalCount,
                              )}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Latest Invoice Section */}
                    {sensitiveData.invoice && (
                      <div className="space-y-2">
                        <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                          {t("latestInvoice")}
                        </h3>
                        <div className="bg-muted/30 rounded-lg p-3 space-y-2">
                          {sensitiveData.invoice.number && (
                            <div className="flex items-center justify-between gap-2 text-sm">
                              <span className="text-muted-foreground shrink-0">
                                {t("invoiceNumber")}
                              </span>
                              <span className="font-mono text-foreground truncate min-w-0">
                                {sensitiveData.invoice.number}
                              </span>
                            </div>
                          )}
                          {sensitiveData.invoice.created && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">
                                {t("date")}
                              </span>
                              <span className="text-foreground">
                                {d(sensitiveData.invoice.created)}
                              </span>
                            </div>
                          )}
                          {sensitiveData.invoice.total !== null && (
                            <div className="flex items-center justify-between text-sm font-medium">
                              <span className="text-muted-foreground">
                                {t("total")}
                              </span>
                              <span className="text-foreground">
                                {money(sensitiveData.invoice.total, "usd")}
                              </span>
                            </div>
                          )}
                          {sensitiveData.invoice.status && (
                            <div className="flex items-center justify-between text-sm">
                              <span className="text-muted-foreground">
                                {t("statusLabel")}
                              </span>
                              <Badge
                                className={cn(
                                  sensitiveData.invoice.status === "paid"
                                    ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))] border-[hsl(var(--success))]/25"
                                    : "bg-muted text-muted-foreground",
                                )}
                              >
                                {t.has(
                                  `invoiceStatus.${sensitiveData.invoice.status}`,
                                )
                                  ? t(
                                      `invoiceStatus.${sensitiveData.invoice.status}`,
                                    )
                                  : sensitiveData.invoice.status}
                              </Badge>
                            </div>
                          )}
                          <div className="flex gap-2 pt-2">
                            {sensitiveData.invoice.hostedUrl && (
                              <a
                                href={sensitiveData.invoice.hostedUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs text-primary hover:underline"
                              >
                                {t("viewInvoice")}
                              </a>
                            )}
                            {sensitiveData.invoice.pdfUrl && (
                              <a
                                href={sensitiveData.invoice.pdfUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="text-xs text-primary hover:underline"
                              >
                                {t("downloadPdf")}
                              </a>
                            )}
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Subscription IDs Section */}
                    <div className="space-y-2">
                      <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wide">
                        {t("referenceIds")}
                      </h3>
                      <div className="bg-muted/30 rounded-lg p-3 space-y-2">
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="text-muted-foreground shrink-0">
                            {t("customerId")}
                          </span>
                          <span className="font-mono text-xs text-foreground truncate min-w-0">
                            {sensitiveData.stripeCustomerId}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2 text-sm">
                          <span className="text-muted-foreground shrink-0">
                            {t("subscriptionId")}
                          </span>
                          <span className="font-mono text-xs text-foreground truncate min-w-0">
                            {sensitiveData.stripeSubscriptionId}
                          </span>
                        </div>
                        {sensitiveData.stripePaymentMethodId && (
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="text-muted-foreground shrink-0">
                              {t("paymentMethodId")}
                            </span>
                            <span className="font-mono text-xs text-foreground truncate min-w-0">
                              {sensitiveData.stripePaymentMethodId}
                            </span>
                          </div>
                        )}
                        {sensitiveData.productId && (
                          <div className="flex items-center justify-between gap-2 text-sm">
                            <span className="text-muted-foreground shrink-0">
                              {t("productId")}
                            </span>
                            <span className="font-mono text-xs text-foreground truncate min-w-0">
                              {sensitiveData.productId}
                            </span>
                          </div>
                        )}
                        {sensitiveData.liveMode !== undefined && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">
                              {t("mode")}
                            </span>
                            <Badge
                              className={
                                sensitiveData.liveMode
                                  ? "bg-destructive/10 text-destructive border-destructive/20"
                                  : "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))] border-[hsl(var(--warning))]/25"
                              }
                            >
                              {sensitiveData.liveMode
                                ? t("modeLive")
                                : t("modeTest")}
                            </Badge>
                          </div>
                        )}
                        {sensitiveData.created && (
                          <div className="flex items-center justify-between text-sm">
                            <span className="text-muted-foreground">
                              {t("created")}
                            </span>
                            <span className="text-foreground">
                              {d(sensitiveData.created)}
                            </span>
                          </div>
                        )}
                      </div>
                    </div>

                    <p className="text-xs text-muted-foreground pt-2 italic">
                      {t("sensitiveFooter")}
                    </p>
                  </div>
                ) : sensitiveInfoVisible ? (
                  <p className="text-sm text-muted-foreground pt-2">
                    {t("noSensitive")}
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground pt-2">
                    {t("revealHint")}
                  </p>
                )}
              </div>
            )}

            {/* Gifted subscription details */}
            {billingInfo.giftedSubscription && (
              <div className="flex flex-col gap-3 p-4 rounded-lg border border-primary/30 bg-primary/5">
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">
                    {t("statusLabel")}
                  </span>
                  <Badge className="bg-primary/10 text-primary border-primary/20">
                    {t("giftedStatus")}
                  </Badge>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-muted-foreground">
                    {t("giftPeriod")}
                  </span>
                  <span className="text-sm font-medium text-foreground">
                    {t("giftRange", {
                      start: d(billingInfo.giftedSubscription.startedAt),
                      end: d(billingInfo.giftedSubscription.expiresAt),
                    })}
                  </span>
                </div>
                <div className="flex items-center gap-2 p-3 rounded-lg bg-primary/10 border border-primary/20 mt-2">
                  <Gift className="h-4 w-4 text-primary shrink-0" />
                  <p className="text-sm text-primary">
                    {t("giftNotice", {
                      plan:
                        getPlanById(billingInfo.giftedSubscription.plan)
                          ?.name || billingInfo.giftedSubscription.plan,
                      date: d(billingInfo.giftedSubscription.expiresAt),
                    })}
                  </p>
                </div>
              </div>
            )}

            {/* Actions for a real Stripe subscription, gift or no gift. A
                    staff-granted or gifted plan alone has no subscription
                    behind it (see lib/billing/staff-plan.ts), so there is
                    nothing here to cancel or reactivate. */}
            {billingInfo.subscription && (
              <div className="flex flex-col gap-2 pt-2">
                <Button
                  variant="outline"
                  onClick={handleOpenBillingPortal}
                  disabled={openingPortal}
                  className="w-full gap-2"
                >
                  {openingPortal ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      {t("opening")}
                    </>
                  ) : (
                    <>
                      <ExternalLink className="h-4 w-4" />
                      {t("manageBilling")}
                    </>
                  )}
                </Button>
                {billingInfo.subscription?.cancelAtPeriodEnd ? (
                  <Button
                    variant="outline"
                    onClick={handleReactivateSubscription}
                    disabled={reactivatingSubscription}
                    className="w-full gap-2"
                  >
                    {reactivatingSubscription ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t("reactivating")}
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-4 w-4" />
                        {t("reactivate")}
                      </>
                    )}
                  </Button>
                ) : trialSubscription ? (
                  <Button
                    variant="outline"
                    data-qa="cancel-trial"
                    onClick={askCancelTrial}
                    className="w-full text-destructive hover:text-destructive hover:bg-destructive/10"
                  >
                    {t("cancelTrial")}
                  </Button>
                ) : (
                  <Button
                    variant="outline"
                    data-qa="cancel-subscription"
                    onClick={() => setShowCancelDialog(true)}
                    className="w-full text-destructive hover:text-destructive hover:bg-destructive/10"
                  >
                    {t("cancelButton")}
                  </Button>
                )}
              </div>
            )}

            {/* Plan Comparison, priced straight from the plan catalog so
                    this can never drift from what checkout actually charges.
                    The monitored-site counts come from the live plan limits,
                    not the catalog, whose numbers are the shipped defaults
                    an admin may since have changed. */}
            {onFreePlan && (
              <div className="flex flex-col gap-3 pt-4 border-t border-border">
                <p className="text-sm font-medium text-muted-foreground">
                  {t("availablePlans")}
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {getPaidPlans().map((paidPlan) => (
                    <div
                      key={paidPlan.id}
                      className={cn(
                        "relative p-3 rounded-lg border transition-colors",
                        paidPlan.id === FEATURED_PLAN
                          ? "border-primary/30 bg-primary/5"
                          : "border-border bg-card hover:bg-secondary/30",
                      )}
                    >
                      {paidPlan.id === FEATURED_PLAN && (
                        <Badge className="absolute -top-2 right-2 text-[10px] bg-primary text-primary-foreground">
                          {t("popular")}
                        </Badge>
                      )}
                      <p className="font-medium text-foreground text-sm">
                        {paidPlan.name}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {tp("monitoredSitesUnit", {
                          count: planLimits[paidPlan.id].scheduledScans,
                        })}
                      </p>
                      <p className="text-sm font-semibold text-primary mt-1">
                        {t("pricePerMonth", {
                          price: money(paidPlan.priceInCents / 100, "usd", 0),
                        })}
                      </p>
                    </div>
                  ))}
                </div>
                <Button asChild className="w-full mt-2 gap-2">
                  <a href={ROUTES.PRICING}>
                    <TrendingUp className="h-4 w-4" aria-hidden="true" />
                    {t("viewAllPlans")}
                  </a>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
        <ReferralEntryLine
          variant="billing"
          onOpen={() => onTabChange("referrals")}
          className="mt-3"
        />
      </section>

      {/* The four usage meters. A rule above the first one separates "what
          you pay for" from "what you have used", so the meters read as one
          group rather than four more peers of the plan section. */}
      <section
        data-skeleton-section="daily"
        className="border-t border-border/50 pt-8"
      >
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("dailyTitle")}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("dailyDescription")}
          </p>
        </div>
        <Card className="rounded-xl border border-border bg-card">
          <CardContent className="pt-6 flex flex-col gap-4">
            {billingInfo.usage.unlimited ? (
              <div className="flex items-center gap-3 p-4 rounded-lg bg-[hsl(var(--success))]/10 border border-[hsl(var(--success))]/25">
                <Zap
                  className="h-5 w-5 text-[hsl(var(--success))]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium text-foreground">
                    {t("unlimitedAccess")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {!onFreePlan
                      ? t("unlimitedScansBodyPlan", { plan: planLabel })
                      : t("unlimitedScansBody")}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-2xl font-bold text-foreground">
                      {count(billingInfo.usage.used)}{" "}
                      <span className="text-muted-foreground text-base font-normal">
                        / {count(billingInfo.usage.limit)}
                      </span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("scansUsedToday")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold text-foreground">
                      {count(billingInfo.usage.remaining)}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("remaining")}
                    </p>
                  </div>
                </div>
                <Progress
                  aria-label={t("dailyUsedLabel")}
                  value={Math.min(
                    100,
                    (billingInfo.usage.used / billingInfo.usage.limit) * 100,
                  )}
                  className="h-2"
                />
                {billingInfo.usage.remaining === 0 && (
                  <InlineAlert tone="error" live="off">
                    {t("dailyLimitReached")}
                  </InlineAlert>
                )}
                {billingInfo.usage.remaining > 0 &&
                  billingInfo.usage.remaining <= 10 && (
                    <InlineAlert tone="warning" live="off">
                      {t("runningLow")}
                    </InlineAlert>
                  )}
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {t("resetsAtTime", {
                      time: new Date(
                        billingInfo.usage.resetsAt,
                      ).toLocaleTimeString(locale, {
                        hour: "2-digit",
                        minute: "2-digit",
                        timeZoneName: "short",
                      }),
                    })}
                  </span>
                </div>
              </>
            )}
          </CardContent>
        </Card>
      </section>

      {/* AI Usage Card */}
      <section data-skeleton-section="ai-usage">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("aiTitle")}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("aiDescription")}
          </p>
        </div>
        <Card className="rounded-xl border border-border bg-card">
          <CardContent className="pt-6 flex flex-col gap-4">
            {billingInfo.aiUsage.unlimited ? (
              <div className="flex items-center gap-3 p-4 rounded-lg bg-[hsl(var(--success))]/10 border border-[hsl(var(--success))]/25">
                <Sparkles
                  className="h-5 w-5 text-[hsl(var(--success))]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium text-foreground">
                    {t("aiUnlimited")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {billingInfo.aiUsage.usingOwnAi
                      ? t("ownKeyNoLimit")
                      : t("noCap")}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-2xl font-bold text-foreground">
                      {count(billingInfo.aiUsage.used)}{" "}
                      <span className="text-muted-foreground text-base font-normal">
                        / {count(billingInfo.aiUsage.limit)}
                      </span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("aiTokensUsed")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold text-foreground">
                      {count(
                        Math.max(
                          0,
                          billingInfo.aiUsage.limit - billingInfo.aiUsage.used,
                        ),
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("remaining")}
                    </p>
                  </div>
                </div>
                <Progress
                  aria-label={t("aiUsedLabel")}
                  value={Math.min(
                    100,
                    (billingInfo.aiUsage.used / billingInfo.aiUsage.limit) *
                      100,
                  )}
                  className="h-2"
                />
                {billingInfo.aiUsage.used >= billingInfo.aiUsage.limit &&
                  (billingInfo.aiUsage.creditBalance > 0 ? (
                    <div className="flex items-center gap-2 p-3 rounded-lg bg-primary/5 border border-primary/20">
                      <Sparkles
                        className="h-4 w-4 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <p className="text-sm text-foreground">
                        {t("aiFreeUsedUp", {
                          balance: count(billingInfo.aiUsage.creditBalance),
                        })}
                      </p>
                    </div>
                  ) : (
                    <InlineAlert tone="error" live="off">
                      {t("aiLimitReached")}
                    </InlineAlert>
                  ))}
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {t("resetsAtDateTime", {
                      date: longDateTime(billingInfo.aiUsage.resetsAt),
                    })}
                  </span>
                </div>
              </>
            )}
            {billingInfo.aiUsage.creditBalance > 0 && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/30 border border-border">
                <Sparkles
                  className="h-4 w-4 text-primary shrink-0"
                  aria-hidden="true"
                />
                <p className="text-sm text-foreground">
                  {t.rich("aiPurchased", {
                    balance: count(billingInfo.aiUsage.creditBalance),
                    strong,
                  })}
                </p>
              </div>
            )}
            {!billingInfo.aiUsage.usingOwnAi && (
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-border">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {t("aiNeedMore")}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("aiNeedMoreBody")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 shrink-0"
                  asChild
                >
                  <a href="/ai-credits">{t("buyMoreCredits")}</a>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      {/* GitHub Review Usage Card */}
      <section data-skeleton-section="github-usage">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("githubTitle")}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("githubDescription")}
          </p>
        </div>
        <Card className="rounded-xl border border-border bg-card">
          <CardContent className="pt-6 flex flex-col gap-4">
            {billingInfo.githubReviewUsage.unlimited ? (
              <div className="flex items-center gap-3 p-4 rounded-lg bg-[hsl(var(--success))]/10 border border-[hsl(var(--success))]/25">
                <FaGithub
                  className="h-5 w-5 text-[hsl(var(--success))]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium text-foreground">
                    {t("githubUnlimited")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {billingInfo.githubReviewUsage.usingOwnAi
                      ? t("ownKeyNoLimit")
                      : t("noCap")}
                  </p>
                </div>
              </div>
            ) : billingInfo.githubReviewUsage.limit === 0 ? (
              <div className="flex items-center gap-3 p-4 rounded-lg bg-muted/30 border border-border">
                <FaGithub
                  className="h-5 w-5 text-muted-foreground"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium text-foreground">
                    {t("notIncluded")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("githubTaste")}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-2xl font-bold text-foreground">
                      {count(billingInfo.githubReviewUsage.used)}{" "}
                      <span className="text-muted-foreground text-base font-normal">
                        / {count(billingInfo.githubReviewUsage.limit)}
                      </span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("reviewTokensUsed")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold text-foreground">
                      {count(
                        Math.max(
                          0,
                          billingInfo.githubReviewUsage.limit -
                            billingInfo.githubReviewUsage.used,
                        ),
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("remaining")}
                    </p>
                  </div>
                </div>
                <Progress
                  aria-label={t("githubUsedLabel")}
                  value={Math.min(
                    100,
                    (billingInfo.githubReviewUsage.used /
                      billingInfo.githubReviewUsage.limit) *
                      100,
                  )}
                  className="h-2"
                />
                {billingInfo.githubReviewUsage.used >=
                  billingInfo.githubReviewUsage.limit &&
                  (billingInfo.githubReviewUsage.creditBalance > 0 ? (
                    <div className="flex items-center gap-2 p-3 rounded-lg bg-primary/5 border border-primary/20">
                      <Sparkles
                        className="h-4 w-4 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <p className="text-sm text-foreground">
                        {t("githubFreeUsedUp", {
                          balance: count(
                            billingInfo.githubReviewUsage.creditBalance,
                          ),
                        })}
                      </p>
                    </div>
                  ) : (
                    <InlineAlert tone="error" live="off">
                      {t("githubLimitReached")}
                    </InlineAlert>
                  ))}
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {t("resetsAtDateTime", {
                      date: longDateTime(
                        billingInfo.githubReviewUsage.resetsAt,
                      ),
                    })}
                  </span>
                </div>
              </>
            )}
            {billingInfo.githubReviewUsage.creditBalance > 0 && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/30 border border-border">
                <Sparkles
                  className="h-4 w-4 text-primary shrink-0"
                  aria-hidden="true"
                />
                <p className="text-sm text-foreground">
                  {t.rich("githubPurchased", {
                    balance: count(billingInfo.githubReviewUsage.creditBalance),
                    strong,
                  })}
                </p>
              </div>
            )}
            {!billingInfo.githubReviewUsage.usingOwnAi &&
              !billingInfo.githubReviewUsage.unlimited &&
              billingInfo.githubReviewUsage.limit > 0 && (
                <div className="flex items-center justify-between gap-3 pt-3 border-t border-border">
                  <div>
                    <p className="text-sm font-medium text-foreground">
                      {t("githubNeedMore")}
                    </p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {t("aiNeedMoreBody")}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-8 shrink-0"
                    asChild
                  >
                    <a href="/github-credits">{t("buyMoreCredits")}</a>
                  </Button>
                </div>
              )}
          </CardContent>
        </Card>
      </section>

      {/* Browserbase (live-browser session) Usage Card */}
      <section data-skeleton-section="browser-usage">
        <div className="mb-4">
          <h2 className="text-base font-semibold tracking-tight text-foreground">
            {t("browserTitle")}
          </h2>
          <p className="text-sm text-muted-foreground mt-0.5">
            {t("browserDescription")}
          </p>
        </div>
        <Card className="rounded-xl border border-border bg-card">
          <CardContent className="pt-6 flex flex-col gap-4">
            {billingInfo.browserbaseUsage.unlimited ? (
              <div className="flex items-center gap-3 p-4 rounded-lg bg-[hsl(var(--success))]/10 border border-[hsl(var(--success))]/25">
                <Monitor
                  className="h-5 w-5 text-[hsl(var(--success))]"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium text-foreground">
                    {t("browserUnlimited")}
                  </p>
                  <p className="text-sm text-muted-foreground">{t("noCap")}</p>
                </div>
              </div>
            ) : billingInfo.browserbaseUsage.limitMinutes === 0 ? (
              <div className="flex items-center gap-3 p-4 rounded-lg bg-muted/30 border border-border">
                <Monitor
                  className="h-5 w-5 text-muted-foreground"
                  aria-hidden="true"
                />
                <div>
                  <p className="font-medium text-foreground">
                    {t("notIncluded")}
                  </p>
                  <p className="text-sm text-muted-foreground">
                    {t("browserUpgrade")}
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-2xl font-bold text-foreground">
                      {minutes(billingInfo.browserbaseUsage.usedSeconds)}{" "}
                      <span className="text-muted-foreground text-base font-normal">
                        {t("browserLimitMinutes", {
                          limit: billingInfo.browserbaseUsage.limitMinutes,
                        })}
                      </span>
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("usedThisMonth")}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold text-foreground">
                      {minutes(
                        Math.max(
                          0,
                          billingInfo.browserbaseUsage.limitMinutes * 60 -
                            billingInfo.browserbaseUsage.usedSeconds,
                        ),
                      )}
                    </p>
                    <p className="text-sm text-muted-foreground">
                      {t("minRemaining")}
                    </p>
                  </div>
                </div>
                <Progress
                  aria-label={t("browserUsedLabel")}
                  value={Math.min(
                    100,
                    (billingInfo.browserbaseUsage.usedSeconds /
                      (billingInfo.browserbaseUsage.limitMinutes * 60)) *
                      100,
                  )}
                  className="h-2"
                />
                {billingInfo.browserbaseUsage.usedSeconds >=
                  billingInfo.browserbaseUsage.limitMinutes * 60 &&
                  (billingInfo.browserbaseUsage.creditBalanceSeconds > 0 ? (
                    <div className="flex items-center gap-2 p-3 rounded-lg bg-primary/5 border border-primary/20">
                      <Sparkles
                        className="h-4 w-4 text-primary shrink-0"
                        aria-hidden="true"
                      />
                      <p className="text-sm text-foreground">
                        {t("browserFreeUsedUp", {
                          balance: minutes(
                            billingInfo.browserbaseUsage.creditBalanceSeconds,
                          ),
                        })}
                      </p>
                    </div>
                  ) : (
                    <InlineAlert tone="error" live="off">
                      {t("browserLimitReached")}
                    </InlineAlert>
                  ))}
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>
                    {t("resetsAtDateTime", {
                      date: longDateTime(billingInfo.browserbaseUsage.resetsAt),
                    })}
                  </span>
                </div>
              </>
            )}
            {billingInfo.browserbaseUsage.creditBalanceSeconds > 0 && (
              <div className="flex items-center gap-2 p-3 rounded-lg bg-muted/30 border border-border">
                <Sparkles
                  className="h-4 w-4 text-primary shrink-0"
                  aria-hidden="true"
                />
                <p className="text-sm text-foreground">
                  {t.rich("browserPurchased", {
                    balance: minutes(
                      billingInfo.browserbaseUsage.creditBalanceSeconds,
                    ),
                    strong,
                  })}
                </p>
              </div>
            )}
            {!billingInfo.browserbaseUsage.unlimited && (
              <div className="flex items-center justify-between gap-3 pt-3 border-t border-border">
                <div>
                  <p className="text-sm font-medium text-foreground">
                    {t("browserNeedMore")}
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">
                    {t("browserNeedMoreBody")}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  className="h-8 shrink-0"
                  asChild
                >
                  <a href="/browser-credits">{t("buyMoreMinutes")}</a>
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      </section>

      {/* This was a hand-rolled `fixed inset-0` overlay painting its own
          `bg-black/50` scrim, which washed out against the light theme (its
          --background is a light grey, so black-on-light read as a different
          product than the Radix dialogs on the tabs either side of this one).
          The shell also owns the max-height and body scroll that kept
          Keep/Cancel reachable on a short viewport, so the panel no longer
          restates them. */}
      <ModalShell
        open={showCancelDialog}
        onClose={() => setShowCancelDialog(false)}
        title={t("cancelDialogTitle")}
        description={t("cancelDialogDescription")}
        icon={
          <XCircle
            className="h-4 w-4 shrink-0 text-destructive"
            aria-hidden="true"
          />
        }
        size="sm"
        footer={
          <>
            <Button
              variant="outline"
              onClick={() => setShowCancelDialog(false)}
              disabled={cancelingSubscription}
            >
              {t("keepSubscription")}
            </Button>
            <Button
              variant={cancelType === "immediate" ? "destructive" : "default"}
              onClick={() =>
                handleCancelSubscription(cancelType === "immediate")
              }
              disabled={cancelingSubscription}
              className="gap-2"
            >
              {cancelingSubscription ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  {t("cancelling")}
                </>
              ) : cancelType === "immediate" ? (
                t("cancelNow")
              ) : (
                t("cancelAtEnd")
              )}
            </Button>
          </>
        }
      >
        <div className="flex flex-col gap-3">
          <label
            className={cn(
              "flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors",
              cancelType === "period_end"
                ? "border-primary bg-primary/5"
                : "border-border hover:border-muted-foreground/50",
            )}
          >
            <input
              type="radio"
              name="cancelType"
              checked={cancelType === "period_end"}
              onChange={() => setCancelType("period_end")}
              className="mt-1"
            />
            <div>
              <p className="font-medium text-foreground">
                {t("optionPeriodEnd")}
              </p>
              <p className="text-sm text-muted-foreground">
                {billingInfo?.subscription?.currentPeriodEnd
                  ? t("optionPeriodEndBody", {
                      date: d(billingInfo.subscription.currentPeriodEnd),
                    })
                  : t("optionPeriodEndBodyNoDate")}
              </p>
            </div>
          </label>

          <label
            className={cn(
              "flex items-start gap-3 p-3 rounded-lg border cursor-pointer transition-colors",
              cancelType === "immediate"
                ? "border-destructive bg-destructive/5"
                : "border-border hover:border-muted-foreground/50",
            )}
          >
            <input
              type="radio"
              name="cancelType"
              checked={cancelType === "immediate"}
              onChange={() => setCancelType("immediate")}
              className="mt-1"
            />
            <div>
              <p className="font-medium text-foreground">
                {t("optionImmediate")}
              </p>
              <p className="text-sm text-muted-foreground">
                {/* Under a gift the account keeps the gifted plan, which is
                    what the success message after this says too. */}
                {billingInfo?.giftedSubscription
                  ? t("optionImmediateGifted", {
                      date: d(billingInfo.giftedSubscription.expiresAt),
                    })
                  : t("optionImmediateBody")}
              </p>
            </div>
          </label>
        </div>
      </ModalShell>

      {confirmDialog}

      {/* Billing Verification Modal */}
      <BillingVerificationModal
        open={showVerificationModal}
        onOpenChange={setShowVerificationModal}
        email={user?.email || ""}
        onVerified={(data) => {
          setSensitiveData(data);
          setSensitiveInfoVisible(true);
        }}
      />
    </div>
  );
}
