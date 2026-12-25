import { getPlanById } from "@/lib/billing/catalog";
import { formatDate } from "@/lib/ui/format-date";
import { formatRelativeTime } from "@/lib/ui/relative-time";
import type {
  DunningAccount,
  MrrMovement,
  PaymentKind,
  RevenueAccount,
  StripeMode,
} from "./types";

/**
 * A calendar day from the snapshot table (`2026-10-01`), which means that day
 * in UTC. formatDate would read it in the viewer's zone and print the day
 * before for anyone west of Greenwich.
 */
export function formatUtcDay(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown date";
  return UTC_DAY.format(date);
}

// lib/ui/format-date.ts has no UTC variant, and these keys are UTC calendar
// days and months, so they are formatted with a fixed zone here.
const UTC_DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  year: "numeric",
  timeZone: "UTC",
});
const UTC_MONTH_DAY = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const UTC_MONTH = new Intl.DateTimeFormat("en-US", {
  month: "short",
  timeZone: "UTC",
});

/** The word every list uses for a ledger row whose account is gone. */
export const DELETED_ACCOUNT = "Deleted account";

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
export function planName(plan: string | null): string {
  if (!plan) return "No plan";
  return getPlanById(plan)?.name ?? plan;
}

/**
 * Who a row is about. A null userId is a deleted account and says so. An
 * account that exists but has no name or email on the row still gets a
 * stable label rather than an empty link.
 */
export function accountLabel(account: Partial<RevenueAccount>): string {
  if (account.userId === null) return DELETED_ACCOUNT;
  return account.name || account.email || "Unknown account";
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
 * "+$300 vs 30 days ago", from the signed gap between the two snapshots. Null
 * without a movement block: the chart says tracking starts today instead.
 */
export function movementLabel(
  movement: MrrMovement | null,
  currency: string,
): string | null {
  if (!movement) return null;
  const delta = movement.endCents - movement.startCents;
  return `${formatSignedMoney(delta, currency)} vs 30 days ago`;
}

/** "Attempt 1 of 2 failed 3d ago". An account Stripe marked past due with
 *  no failed renewal in the ledger says so rather than inventing an attempt. */
export function dunningHeadline(
  account: Pick<DunningAccount, "attemptCount" | "lastFailedAt">,
  policyAttempts: number,
): string {
  if (account.attemptCount === null)
    return "Past due, no failed renewal recorded";
  const ago = account.lastFailedAt
    ? formatRelativeTime(account.lastFailedAt)
    : "";
  const base = `Attempt ${account.attemptCount} of ${policyAttempts} failed`;
  return ago ? `${base} ${ago}` : base;
}

/** When Stripe retries next, or the plain fact that it has no retry booked. */
export function nextRetryLabel(nextAttemptAt: string | null): string {
  return nextAttemptAt
    ? `Stripe retries ${formatDate(nextAttemptAt)}`
    : "No retry scheduled";
}

const ORDINAL_WORDS = ["", "first", "second", "third", "fourth", "fifth"];

/** "second" for the retry limit, so the warning reads the policy the code
 *  enforces rather than a number typed into the copy. */
export function ordinalWord(n: number): string {
  return ORDINAL_WORDS[n] || `${n}th`;
}

export const PAYMENT_STATUS_LABEL: Record<PaymentKind, string> = {
  payment_succeeded: "Paid",
  credit_purchase: "Credit pack",
  unmatched_payment: "No account",
  donation: "Donation",
  refund: "Refunded",
};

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
export function renewalLabel(at: string, ends: boolean): string {
  return `${ends ? "Ends" : "Renews"} ${formatDate(at)}`;
}

/** "Dec 6" from an ISO date or a month key, for the chart axis. */
export function axisLabel(value: string, granularity: "day" | "month"): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return (granularity === "month" ? UTC_MONTH : UTC_MONTH_DAY).format(d);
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
): ChartPoint[] {
  return trend.map((p) => ({
    label: axisLabel(p.date, "day"),
    mrr: p.mrrCents / 100,
  }));
}

export function cashChartData(
  months: Array<{ month: string; paidCents: number; refundedCents: number }>,
): ChartPoint[] {
  return months.map((m) => ({
    label: axisLabel(m.month, "month"),
    paid: m.paidCents / 100,
    refunded: m.refundedCents / 100,
  }));
}

/** Fewer points than this and the chart says tracking starts today. */
export const MIN_TREND_POINTS = 2;

/** One sentence for the chart's accessible name. */
export function mrrTrendSummary(
  trend: Array<{ date: string; mrrCents: number }>,
  currency: string,
): string {
  if (trend.length < MIN_TREND_POINTS) return "MRR chart has no trend yet.";
  const first = trend[0];
  const last = trend[trend.length - 1];
  return `MRR from ${formatMoney(first.mrrCents, currency)} on ${formatUtcDay(first.date)} to ${formatMoney(last.mrrCents, currency)} on ${formatUtcDay(last.date)}.`;
}

export function cashTrendSummary(
  months: Array<{ month: string; paidCents: number; refundedCents: number }>,
  currency: string,
): string {
  if (months.length === 0) return "Cash chart has no payments yet.";
  const paid = months.reduce((sum, m) => sum + m.paidCents, 0);
  const refunded = months.reduce((sum, m) => sum + m.refundedCents, 0);
  return `Cash received over ${months.length} months: ${formatMoney(paid, currency)} paid, ${formatMoney(refunded, currency)} refunded.`;
}

/** Share of the widest MRR cell, for the plan mix bars. At least 2 so a
 *  non-zero plan is never an invisible bar. */
export function barPercent(value: number, max: number): number {
  if (value <= 0 || max <= 0) return 0;
  return Math.max(2, Math.round((value / max) * 100));
}
