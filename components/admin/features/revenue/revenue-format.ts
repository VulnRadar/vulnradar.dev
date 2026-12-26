import type { useTranslations } from "next-intl";
import { getPlanById } from "@/lib/billing/catalog";
import { createFormatters } from "@/lib/i18n/format";
import { formatRelativeTime } from "@/lib/ui/relative-time";
import type {
  DunningAccount,
  MrrMovement,
  PaymentKind,
  RevenueAccount,
  StripeMode,
} from "./types";

/** The `adminContent.revenue` translator. */
export type RevenueT = ReturnType<typeof useTranslations>;

/** A date in the viewer's zone, or the words for one that cannot be read. */
export function day(t: RevenueT, locale: string, value: string): string {
  return createFormatters(locale).date(value) ?? t("unknownDate");
}

/**
 * A calendar day from the snapshot table (`2026-10-01`), which means that day
 * in UTC. The viewer's zone would print the day before for anyone west of
 * Greenwich.
 */
export function formatUtcDay(
  t: RevenueT,
  locale: string,
  value: string,
): string {
  const utc = createFormatters(locale, { timeZone: "UTC" });
  return utc.date(value) ?? t("unknownDate");
}

/**
 * Money from the row's own currency, en-US like the dates. A whole-dollar
 * amount prints without cents ("$20"), anything else with both ("$8.86").
 * A currency code Intl does not know falls back to the amount and the code,
 * so a bad row still prints a number rather than throwing in render.
 */
export function formatMoney(cents: number, currency = "USD"): string {
  const code = (currency || "USD").toUpperCase();
  const whole = cents % 100 === 0;
  try {
    return (cents / 100).toLocaleString("en-US", {
      style: "currency",
      currency: code,
      minimumFractionDigits: whole ? 0 : 2,
      maximumFractionDigits: 2,
    });
  } catch {
    return `${(cents / 100).toFixed(2)} ${code}`;
  }
}

/** "+$300" or "-$300", ASCII sign, never a dash glyph. */
export function formatSignedMoney(cents: number, currency = "USD"): string {
  if (cents === 0) return formatMoney(0, currency);
  const body = formatMoney(Math.abs(cents), currency);
  return cents > 0 ? `+${body}` : `-${body}`;
}

export function formatCount(n: number): string {
  return n.toLocaleString("en-US");
}

/** The plan's catalog name, or the stored id when the catalog does not know it. */
export function planName(t: RevenueT, plan: string | null): string {
  if (!plan) return t("account.noPlan");
  return getPlanById(plan)?.name ?? plan;
}

/**
 * Who a row is about. A null userId is a deleted account and says so. An
 * account that exists but has no name or email on the row still gets a
 * stable label rather than an empty link.
 */
export function accountLabel(
  t: RevenueT,
  account: Partial<RevenueAccount>,
): string {
  if (account.userId === null) return t("account.deleted");
  return account.name || account.email || t("account.unknown");
}

export function accountHref(account: Partial<RevenueAccount>): string | null {
  return account.userId == null
    ? null
    : `/admin?tab=users&user=${account.userId}`;
}

type StripeObject = "customers" | "invoices" | "payments";

/**
 * A Stripe dashboard link, only when the key's mode is known: a test-mode
 * object opened on the live dashboard is a 404 that reads as a missing
 * record. The id is encoded because it comes from a webhook payload.
 */
export function stripeDashboardUrl(
  mode: StripeMode,
  kind: StripeObject,
  id: string | null | undefined,
): string | null {
  if (!id || mode === "unknown") return null;
  const prefix = mode === "test" ? "test/" : "";
  return `https://dashboard.stripe.com/${prefix}${kind}/${encodeURIComponent(id)}`;
}

/**
 * "MRR +$300 vs 30 days ago", from the signed gap between the two snapshots.
 * Null without a movement block: the chart says tracking starts today instead.
 */
export function movementLabel(
  t: RevenueT,
  movement: MrrMovement | null,
  currency: string,
): string | null {
  if (!movement) return null;
  const delta = movement.endCents - movement.startCents;
  return t("headline.movement", { delta: formatSignedMoney(delta, currency) });
}

/** "Attempt 1 of 2 failed 3d ago". An account Stripe marked past due with
 *  no failed renewal in the ledger says so rather than inventing an attempt. */
export function dunningHeadline(
  t: RevenueT,
  locale: string,
  account: Pick<DunningAccount, "attemptCount" | "lastFailedAt">,
  policyAttempts: number,
): string {
  if (account.attemptCount === null) return t("attention.pastDueNoRecord");
  const values = { attempt: account.attemptCount, max: policyAttempts };
  const at = account.lastFailedAt;
  // English keeps the product's compact "3d ago".
  const ago = !at
    ? ""
    : locale.startsWith("en")
      ? formatRelativeTime(at)
      : createFormatters(locale).relativeTime(at);
  return ago
    ? t("attention.attemptFailedAgo", { ...values, ago })
    : t("attention.attemptFailed", values);
}

/** When Stripe retries next, or the plain fact that it has no retry booked. */
export function nextRetryLabel(
  t: RevenueT,
  locale: string,
  nextAttemptAt: string | null,
): string {
  return nextAttemptAt
    ? t("attention.retries", { date: day(t, locale, nextAttemptAt) })
    : t("attention.noRetry");
}

export const PAYMENT_STATUS_TONE: Record<
  PaymentKind,
  "ok" | "warn" | "crit" | "info"
> = {
  payment_succeeded: "ok",
  credit_purchase: "info",
  unmatched_payment: "crit",
  donation: "ok",
  refund: "warn",
};

/** "Renews Dec 9, 2026" or "Ends Dec 9, 2026". */
export function renewalLabel(
  t: RevenueT,
  locale: string,
  at: string,
  ends: boolean,
): string {
  return t(ends ? "renewals.ends" : "renewals.renews", {
    date: day(t, locale, at),
  });
}

/** "Dec 6" from an ISO date or a month key, for the chart axis. */
export function axisLabel(
  value: string,
  granularity: "day" | "month",
  locale = "en-US",
): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  if (granularity === "day") {
    return createFormatters(locale, { timeZone: "UTC" }).monthDay(d) ?? value;
  }
  return new Intl.DateTimeFormat(locale, {
    month: "short",
    timeZone: "UTC",
  }).format(d);
}

export interface ChartPoint {
  label: string;
  /** Dollars, not cents: the chart's axis prints them as they are. */
  mrr?: number;
  paid?: number;
  refunded?: number;
}

export function mrrChartData(
  trend: Array<{ date: string; mrrCents: number }>,
  locale?: string,
): ChartPoint[] {
  return trend.map((p) => ({
    label: axisLabel(p.date, "day", locale),
    mrr: p.mrrCents / 100,
  }));
}

export function cashChartData(
  months: Array<{ month: string; paidCents: number; refundedCents: number }>,
  locale?: string,
): ChartPoint[] {
  return months.map((m) => ({
    label: axisLabel(m.month, "month", locale),
    paid: m.paidCents / 100,
    refunded: m.refundedCents / 100,
  }));
}

/** Fewer points than this and the chart says tracking starts today. */
export const MIN_TREND_POINTS = 2;

/** One sentence for the chart's accessible name. */
export function mrrTrendSummary(
  t: RevenueT,
  locale: string,
  trend: Array<{ date: string; mrrCents: number }>,
  currency: string,
): string {
  if (trend.length < MIN_TREND_POINTS) return t("trend.noMrrTrend");
  const first = trend[0];
  const last = trend[trend.length - 1];
  return t("trend.mrrSummary", {
    from: formatMoney(first.mrrCents, currency),
    fromDate: formatUtcDay(t, locale, first.date),
    to: formatMoney(last.mrrCents, currency),
    toDate: formatUtcDay(t, locale, last.date),
  });
}

export function cashTrendSummary(
  t: RevenueT,
  months: Array<{ month: string; paidCents: number; refundedCents: number }>,
  currency: string,
): string {
  if (months.length === 0) return t("trend.noCash");
  const paid = months.reduce((sum, m) => sum + m.paidCents, 0);
  const refunded = months.reduce((sum, m) => sum + m.refundedCents, 0);
  return t("trend.cashSummary", {
    months: months.length,
    paid: formatMoney(paid, currency),
    refunded: formatMoney(refunded, currency),
  });
}

/** Share of the widest MRR cell, for the plan mix bars. At least 2 so a
 *  non-zero plan is never an invisible bar. */
export function barPercent(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(2, Math.round((value / max) * 100));
}
