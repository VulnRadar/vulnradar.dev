import Link from "next/link";
import { useTranslations } from "next-intl";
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
import { useFormatters } from "@/lib/i18n/hooks";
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

type Translate = (
  key:
    | "limitWaitSeconds"
    | "limitWaitMinutes"
    | "limitWaitHours"
    | "limitWaitHoursMinutes",
  values: Record<string, number>,
) => string;

/**
 * "45 seconds", "42 minutes", "2 hours 12 minutes". How long is left, never a
 * wall-clock zone (the exact local time goes in a tooltip). `t` is the
 * `common` translator, so the units come in the reader's language.
 */
export function formatWait(t: Translate, seconds: number): string {
  if (seconds < 90)
    return t("limitWaitSeconds", { count: Math.max(1, seconds) });
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return t("limitWaitMinutes", { count: minutes });
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest === 0
    ? t("limitWaitHours", { count: hours })
    : t("limitWaitHoursMinutes", { hours, minutes: rest });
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

const PLAN_LINK = BILLING_ENABLED ? { href: ROUTES.PRICING } : null;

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
  const t = useTranslations("common");
  const fmt = useFormatters();
  const kind = classifyLimit(error);
  if (!kind) return null;

  const wait = waitSeconds(error);
  const waitText = wait !== null ? formatWait(t, wait) : null;
  const resetTitle = error.resets_at
    ? (fmt.dateTime(error.resets_at) ?? undefined)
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
        {kind === "quota" ? t("limitSeePlans") : t("limitComparePlans")}
      </Link>
    </Button>
  );

  if (kind === "quota") {
    const counted =
      typeof error.used === "number" && typeof error.limit === "number"
        ? `${t("limitUsed", { used: error.used, limit: error.limit })} `
        : "";
    return (
      <InlineAlert
        tone="warning"
        title={t("limitQuotaTitle")}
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
        {waitText
          ? t.rich("limitResetsIn", {
              wait: waitText,
              time: (chunks) => (
                <span title={resetTitle} className="font-medium">
                  {chunks}
                </span>
              ),
            })
          : t("limitResetsDaily")}
      </InlineAlert>
    );
  }

  if (kind === "too_fast") {
    return (
      <InlineAlert
        tone="warning"
        title={t("limitTooFastTitle")}
        className={className}
        actions={actions}
      >
        {waitText
          ? t("limitTooFastWait", { wait: waitText })
          : t("limitTooFastNoWait")}
        {server && error.code === "TARGET_RATE_LIMIT" ? ` ${server}` : null}
      </InlineAlert>
    );
  }

  if (kind === "concurrent") {
    const counted =
      typeof error.limit === "number"
        ? `${t("limitOnYourPlan", { limit: error.limit })} `
        : "";
    return (
      <InlineAlert
        tone="info"
        title={t("limitConcurrentTitle")}
        className={className}
        actions={actions}
      >
        {counted}
        {waitText
          ? t("limitConcurrentWait", { wait: waitText })
          : t("limitConcurrentNoWait")}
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
      t("limitOffLimitsDefault", { app: APP_NAME });
    // The rules could not be checked: that clears on its own, so it is a
    // wait, not a target that is off limits.
    const paused = reasonCode === "RULES_UNAVAILABLE";
    return (
      <InlineAlert
        tone={paused ? "warning" : "error"}
        title={paused ? t("limitPausedTitle") : t("limitOffLimitsTitle")}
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
        title={t("limitPermissionTitle")}
        actions={actions}
      >
        {server ? `${server} ` : ""}
        {names.length > 0
          ? t("limitPermissionNamed", { names: joinNames(names, fmt.locale) })
          : t("limitPermissionAnyone")}
      </PanelOrAlert>
    );
  }

  // plan
  const counted =
    typeof error.used === "number" && typeof error.limit === "number" && subject
      ? t("limitPlanInUse", {
          used: error.used,
          limit: error.limit,
          subject,
        })
      : typeof error.limit === "number" && subject
        ? t("limitPlanAllows", { limit: error.limit, subject })
        : t("limitPlanStops");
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
      {t("limitPlanKeeps")}
    </PanelOrAlert>
  );
}

/** A list of names as the reader's language writes one ("A, B and C"). */
function joinNames(names: string[], locale: string): string {
  return new Intl.ListFormat(locale, {
    style: "long",
    type: "conjunction",
  }).format(names);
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
