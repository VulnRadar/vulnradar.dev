import Link from "next/link";
import { Button } from "@/components/ui/button";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  APP_NAME,
  BILLING_ENABLED,
  ROUTES,
} from "@/lib/config/client-constants";
import {
  ACCESS_REFUSAL_TEXT,
  isAccessRefusalCode,
} from "@/lib/scanner/access-refusal-codes";
import { formatDateTime } from "@/lib/ui/format-date";
import { pluralize } from "@/lib/ui/plural";
import { cn } from "@/lib/ui/utils";

/**
 * The error body a refused request carries today, as the caller already holds
 * it. Nothing here is new on the wire: `error`, `code` and the quota fields
 * come from lib/api/rate-limit-response.ts, `retryAfter` is the Retry-After
 * header (seconds) the caller read off the response, and `details` is the v4
 * envelope's own object.
 */
export interface LimitError {
  error?: string;
  code?: string;
  status?: number;
  limit?: number;
  used?: number;
  remaining?: number;
  /** ISO time the daily quota frees up, as `resets_at` arrives. */
  resets_at?: string;
  /** Seconds, from the Retry-After header. */
  retryAfter?: number;
  details?: Record<string, unknown>;
}

export type LimitKind =
  "quota" | "too_fast" | "concurrent" | "permission" | "plan" | "off_limits";

/**
 * Which of the six refusals this is, or null when it is none of them (a 500, a
 * validation error), so a caller can fall through to its own error box.
 *
 * The code is the answer when the server gave one; the status is only the
 * fallback for a refusal that carries none. Three different 429s exist and only
 * the daily quota is about the plan, which is why they are not one kind.
 */
export function classifyLimit(err: LimitError): LimitKind | null {
  switch (err.code) {
    case "DAILY_LIMIT":
    case "API_QUOTA_EXCEEDED":
      return "quota";
    case "CONCURRENT_SCAN_LIMIT":
      return "concurrent";
    case "RATE_LIMITED":
    case "BULK_RATE_LIMIT":
    case "TARGET_RATE_LIMIT":
      return "too_fast";
    case "UPGRADE_REQUIRED":
    case "BROWSER_QUOTA_EXHAUSTED":
    case "CRAWL_PAGE_LIMIT":
      return "plan";
    case "BLOCKED":
      return "off_limits";
    case "FORBIDDEN":
    case "SCOPE_MISSING":
    case "DOMAIN_NOT_VERIFIED":
    case "TERMS_ACCEPTANCE_REQUIRED":
      return "permission";
  }
  if (err.status === 429) return "too_fast";
  if (err.status === 402) return "plan";
  if (err.status === 403) return "permission";
  return null;
}

/** Seconds until the limit clears, from the header first and the reset time second. */
export function waitSeconds(err: LimitError, now = Date.now()): number | null {
  if (typeof err.retryAfter === "number" && err.retryAfter > 0) {
    return Math.ceil(err.retryAfter);
  }
  if (err.resets_at) {
    const at = new Date(err.resets_at).getTime();
    if (!Number.isNaN(at) && at > now) return Math.ceil((at - now) / 1000);
  }
  return null;
}

/**
 * "45 seconds", "42 minutes", "2 hours 12 minutes". How long is left, never a
 * wall-clock zone (the exact local time goes in a tooltip).
 */
export function formatWait(seconds: number): string {
  if (seconds < 90) return pluralize(Math.max(1, seconds), "second");
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return pluralize(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? pluralize(hours, "hour")
    : `${pluralize(hours, "hour")} ${pluralize(rest, "minute")}`;
}

export interface LimitNoticeProps {
  error: LimitError;
  /**
   * What the limit counts, in the plural ("schedules", "API keys"), for the
   * plan-limit headline: "4 of 4 schedules in use".
   */
  subject?: string;
  /** Who can lift a permission block, by name. Without it the copy points at whoever manages the account. */
  grantedBy?: string[];
  /** The action's own extra buttons (Schedule it for later, Watch it), after the built-in ones. */
  actions?: React.ReactNode;
  /** "alert" is a box above or under the form; "panel" stands in for a page or a panel. Defaults by kind. */
  layout?: "alert" | "panel";
  className?: string;
}

const PLAN_LINK = BILLING_ENABLED
  ? { href: ROUTES.PRICING, label: "Compare plans" }
  : null;

/**
 * One notice for every way a request is turned away for a limit or for access.
 *
 * Each says what stopped the action, when it clears or what would change it,
 * and never takes the person's input with it: it renders beside the form, it
 * does not replace it. Built from the error the caller already has, so a call
 * site passes the response body and, where it knows them, a subject and the
 * names that can grant access.
 *
 * Rate limits are told as a wait ("in 2 hours"), with the exact local time in
 * a tooltip, never as a clock time in a zone the person is not in.
 */
export function LimitNotice({
  error,
  subject,
  grantedBy,
  actions,
  layout,
  className,
}: LimitNoticeProps) {
  const kind = classifyLimit(error);
  if (!kind) return null;

  const wait = waitSeconds(error);
  const waitText = wait !== null ? formatWait(wait) : null;
  const resetTitle = error.resets_at
    ? formatDateTime(error.resets_at)
    : undefined;
  const server = error.error?.trim();
  const plans = PLAN_LINK && (
    <Button
      asChild
      size="sm"
      variant={kind === "plan" ? "default" : "outline"}
      className="max-sm:h-11"
      data-primary-action
    >
      <Link href={PLAN_LINK.href}>
        {kind === "quota" ? "See plans" : PLAN_LINK.label}
      </Link>
    </Button>
  );

  if (kind === "quota") {
    const counted =
      typeof error.used === "number" && typeof error.limit === "number"
        ? `${error.used} of ${error.limit} used. `
        : "";
    return (
      <InlineAlert
        tone="warning"
        title="You have used up today's allowance."
        className={className}
        actions={
          (plans || actions) && (
            <>
              {plans}
              {actions}
            </>
          )
        }
      >
        {counted}
        {waitText ? (
          <>
            It resets in{" "}
            <span title={resetTitle} className="font-medium">
              {waitText}
            </span>
            .
          </>
        ) : (
          "It resets every day, so waiting works."
        )}
      </InlineAlert>
    );
  }

  if (kind === "too_fast") {
    return (
      <InlineAlert
        tone="warning"
        title="Too many attempts."
        className={className}
        actions={actions}
      >
        {waitText
          ? `Wait ${waitText} and try again. Nothing ran.`
          : "Wait a moment and try again. Nothing ran."}
        {server && error.code === "TARGET_RATE_LIMIT" ? ` ${server}` : null}
      </InlineAlert>
    );
  }

  if (kind === "concurrent") {
    const counted =
      typeof error.limit === "number"
        ? `${error.limit} of ${error.limit} on your plan. `
        : "";
    return (
      <InlineAlert
        tone="info"
        title="You already have scans running."
        className={className}
        actions={actions}
      >
        {counted}
        {waitText
          ? `Try again in ${waitText}, or when one of them finishes.`
          : "Try again when one of them finishes."}
      </InlineAlert>
    );
  }

  if (kind === "off_limits") {
    // details.reasonCode names the kind of access rule; a refusal without one
    // (a private address) keeps its own reason.
    const reasonCode = isAccessRefusalCode(error.details?.reasonCode)
      ? error.details.reasonCode
      : null;
    const reason =
      typeof error.details?.reason === "string" ? error.details.reason : null;
    const text =
      (reasonCode && ACCESS_REFUSAL_TEXT[reasonCode]) ??
      reason ??
      server ??
      `${APP_NAME} will not scan that address.`;
    // The rules could not be checked: that clears on its own, so it is a
    // wait, not a target that is off limits.
    const paused = reasonCode === "RULES_UNAVAILABLE";
    return (
      <InlineAlert
        tone={paused ? "warning" : "error"}
        title={
          paused
            ? "Scanning is paused for a moment."
            : "That target is off limits."
        }
        className={className}
        actions={actions}
      >
        {text}
      </InlineAlert>
    );
  }

  const asPanel = (layout ?? "panel") === "panel";
  const panel = cn(
    "rounded-xl border border-border bg-card p-5 sm:p-6",
    className,
  );

  if (kind === "permission") {
    const names = grantedBy?.filter(Boolean) ?? [];
    return (
      <PanelOrAlert
        asPanel={asPanel}
        panelClass={panel}
        alertClass={className}
        title="You do not have access to this."
        actions={actions}
      >
        {server ? `${server} ` : ""}
        {names.length > 0
          ? `${joinNames(names)} can change your access.`
          : "Whoever manages this account or team can change your access."}
      </PanelOrAlert>
    );
  }

  // plan
  const counted =
    typeof error.used === "number" && typeof error.limit === "number" && subject
      ? `${error.used} of ${error.limit} ${subject} in use`
      : typeof error.limit === "number" && subject
        ? `Your plan allows ${error.limit} ${subject}`
        : "Your plan stops here";
  return (
    <PanelOrAlert
      asPanel={asPanel}
      panelClass={panel}
      alertClass={className}
      title={counted}
      actions={
        (plans || actions) && (
          <>
            {plans}
            {actions}
          </>
        )
      }
    >
      {server ? `${server} ` : ""}
      Everything you already have stays as it is.
    </PanelOrAlert>
  );
}

function joinNames(names: string[]): string {
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

/** The panel form is a heading, a sentence and the buttons; the alert form is the same in an InlineAlert. */
function PanelOrAlert({
  asPanel,
  panelClass,
  alertClass,
  title,
  actions,
  children,
}: {
  asPanel: boolean;
  panelClass: string;
  alertClass?: string;
  title: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (!asPanel) {
    return (
      <InlineAlert
        tone="warning"
        title={title}
        className={alertClass}
        actions={actions}
      >
        {children}
      </InlineAlert>
    );
  }
  return (
    <section className={panelClass}>
      <h2 className="text-base font-semibold tracking-tight text-foreground">
        {title}
      </h2>
      <p className="mt-1.5 max-w-[56ch] text-sm leading-relaxed text-muted-foreground">
        {children}
      </p>
      {actions && <div className="mt-4 flex flex-wrap gap-2">{actions}</div>}
    </section>
  );
}
