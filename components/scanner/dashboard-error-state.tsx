"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  Check,
  Clock,
  Copy,
  History as HistoryIcon,
  Hourglass,
  KeyRound,
  RotateCcw,
  ServerCrash,
  ShieldOff,
  ShieldX,
  WifiOff,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  BILLING_ENABLED,
  ROUTES,
  SUPPORT_EMAIL,
} from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { useFocusOnMount } from "@/lib/hooks/use-focus-on-mount";
import { EmailLink } from "@/components/shared/email-link";
import { InlineAlert } from "@/components/shared/inline-alert";
import type { AccessRefusalCode } from "@/lib/scanner/access-refusal";
import {
  useCopyFeedback,
  CopiedAnnouncement,
} from "@/components/shared/copy-feedback";

/** The access rule behind a refusal. The server sends it to admins only. */
export interface AccessRuleDetail {
  type: string | null;
  value: string | null;
  reason: string | null;
  adminUrl: string;
}

interface DashboardErrorStateProps {
  error: string;
  details?: string;
  url?: string;
  status?: number;
  /**
   * The v4 error code (`TARGET_RATE_LIMIT`, `CONCURRENT_SCAN_LIMIT`,
   * `DAILY_LIMIT`...). Three different things arrive as HTTP 429 and only one
   * of them is about the caller's plan, so without this the screen had to
   * guess from message text and got it wrong in the direction that costs
   * money: it told people to upgrade.
   */
  code?: string;
  /**
   * Which kind of access rule refused a BLOCKED target (BLOCKED_BY_OWNER,
   * NOT_ON_ALLOWLIST...). Without it every refusal read as "private address
   * space", which is wrong for all of them.
   */
  reasonCode?: string;
  /** The rule itself, present only when the viewer is an admin. */
  rule?: AccessRuleDetail;
  /** Runs the same scan again, with the same URL, mode and options. */
  onRetry: () => void;
  /**
   * Clears the failure and returns to the empty scan form. Both buttons used
   * to call onRetry, and onRetry was the reset: the primary button said
   * "Try again" and did nothing of the kind, leaving the user to retype the
   * URL and re-pick every option to retry a scan that had failed on a
   * transient error.
   */
  onBack: () => void;
  /**
   * Skips the heuristic classifier below for cases the caller already knows
   * the exact kind of, such as a structured 422 from an authenticated scan.
   */
  forcedKind?: ErrorKind;
}

export type ErrorKind =
  | "blocked"
  | "network"
  | "rate_limit"
  | "target_busy"
  | "too_many_running"
  | "validation"
  | "server"
  | "auth_failed"
  /** The scan was stopped before it finished, by its owner or by staff. */
  | "cancelled"
  /** The scan ran past its time limit and was stopped. */
  | "timeout"
  /** The page stopped waiting. The scan itself is still going. */
  | "still_running"
  | "generic";

function classifyError(
  error: string,
  status?: number,
  code?: string,
): ErrorKind {
  // The code is the answer when the server gave one; the sentence below is
  // only for a failure that never reached it (a dropped connection) or a
  // refusal that carries no code.
  if (code === "BLOCKED") return "blocked";
  if (code === "INVALID_REQUEST" || code === "INVALID_ID") return "validation";
  const e = error.toLowerCase();
  if (
    e.includes("cannot be scanned") ||
    e.includes("blocked") ||
    e.includes("not allowed") ||
    e.includes("private") ||
    e.includes("loopback")
  ) {
    return "blocked";
  }
  if (
    e.includes("failed to connect") ||
    e.includes("network") ||
    e.includes("timeout") ||
    e.includes("econnrefused") ||
    e.includes("enotfound") ||
    e.includes("etimedout")
  ) {
    return "network";
  }
  // Three different 429s reach this screen and only one of them is about the
  // caller's plan. Collapsing them meant a free user who hit the shared
  // per-target limiter was told, in the headline, that a higher plan would fix
  // it. It would not: that bucket protects the site being scanned and is
  // counted across every account. The server names which one it is
  // (code), and the message text is the fallback for a response that
  // carries none.
  if (code === "TARGET_RATE_LIMIT" || e.includes("scanned too many times")) {
    return "target_busy";
  }
  if (
    code === "CONCURRENT_SCAN_LIMIT" ||
    e.includes("already have") ||
    e.includes("scan(s) running")
  ) {
    return "too_many_running";
  }
  if (status === 429 || e.includes("rate limit") || e.includes("too many")) {
    return "rate_limit";
  }
  if (
    e.includes("invalid") ||
    e.includes("valid domain") ||
    e.includes("please enter") ||
    status === 400
  ) {
    return "validation";
  }
  if (status !== undefined && status >= 500) {
    return "server";
  }
  return "generic";
}

const ERROR_META: Record<
  ErrorKind,
  {
    title: string;
    /** What happened, then what to do about it. */
    description: string;
    icon: typeof ShieldX;
    rail: string;
    accent: string;
    /** Same subject-panel rule the scan verdict follows: the one panel that
     *  says what this screen IS carries the tone. /5 for the contrast reason
     *  documented on VERDICT in components/scanner/scan-summary.tsx. */
    tint: string;
    edge: string;
    tile: string;
    /** False when the message is our own explanation rather than something the
     *  scanner said, so there is no "Scanner output" to show or copy. */
    scannerOutput?: boolean;
  }
> = {
  blocked: {
    title: "That target is off limits",
    description:
      "The URL resolves to private, loopback or otherwise reserved address space. Scanning it would hit infrastructure the scanner is not allowed to reach. Point it at a publicly resolvable hostname instead.",
    icon: ShieldOff,
    rail: "bg-[hsl(var(--severity-medium))]",
    accent: "text-[hsl(var(--severity-medium))]",
    tint: "bg-[hsl(var(--severity-medium))]/5",
    edge: "border-[hsl(var(--severity-medium))]/30",
    tile: "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))]",
  },
  network: {
    title: "The target never answered",
    description:
      "No TCP connection, so nothing could be checked. The host may be down, behind a firewall, or dropping requests it does not recognise. Confirm it loads in a browser, then run the scan again.",
    icon: WifiOff,
    rail: "bg-destructive",
    accent: "text-destructive",
    tint: "bg-destructive/5",
    edge: "border-destructive/30",
    tile: "bg-destructive/10 text-destructive",
  },
  rate_limit: {
    title: "You have used up this window's scans",
    description: BILLING_ENABLED
      ? "The daily scan limit for your plan is spent. It resets on a rolling window, so waiting works. A higher plan raises the cap if you need it sooner."
      : "The scan rate limit for this deployment is spent. It resets on a rolling window, so waiting a few minutes is enough.",
    icon: Clock,
    rail: "bg-primary",
    accent: "text-primary",
    tint: "bg-primary/5",
    edge: "border-primary/30",
    tile: "bg-primary/10 text-primary",
  },
  target_busy: {
    title: "That site has been scanned a lot in the last hour",
    description:
      "Not your limit: this one counts every scan of that address, from everybody, and it exists so we do not hammer somebody's site. It clears within the hour. Scanning a different address still works right now, and a higher plan does not change this one.",
    icon: Clock,
    rail: "bg-primary",
    accent: "text-primary",
    tint: "bg-primary/5",
    edge: "border-primary/30",
    tile: "bg-primary/10 text-primary",
  },
  too_many_running: {
    title: "You already have scans running",
    description:
      "Your plan allows a set number at once, and they are all busy. They usually finish in under a minute; this one will start as soon as one of them does. Nothing has been lost and nothing was charged.",
    icon: Clock,
    rail: "bg-primary",
    accent: "text-primary",
    tint: "bg-primary/5",
    edge: "border-primary/30",
    tile: "bg-primary/10 text-primary",
  },
  validation: {
    title: "The scanner rejected that input",
    description:
      "We could not validate that URL or those scan options. A bare domain like example.com works, and so does a full https:// link with a path. Double-check the address and options, then try again.",
    icon: AlertCircle,
    rail: "bg-[hsl(var(--severity-medium))]",
    accent: "text-[hsl(var(--severity-medium))]",
    tint: "bg-[hsl(var(--severity-medium))]/5",
    edge: "border-[hsl(var(--severity-medium))]/30",
    tile: "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))]",
  },
  server: {
    title: "The scanner broke, not your target",
    description:
      "Something failed server-side partway through the run. The error is logged with the reference below. Retrying usually works, since these are almost always transient.",
    icon: ServerCrash,
    rail: "bg-destructive",
    accent: "text-destructive",
    tint: "bg-destructive/5",
    edge: "border-destructive/30",
    tile: "bg-destructive/10 text-destructive",
  },
  auth_failed: {
    title: "Login failed before the scan ran",
    description:
      "The login could not sign in, so nothing was scanned. Nothing partial was saved. Check the login details and try again.",
    icon: KeyRound,
    rail: "bg-[hsl(var(--severity-medium))]",
    accent: "text-[hsl(var(--severity-medium))]",
    tint: "bg-[hsl(var(--severity-medium))]/5",
    edge: "border-[hsl(var(--severity-medium))]/30",
    tile: "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))]",
  },
  cancelled: {
    title: "This scan was cancelled",
    description:
      "It was stopped before it finished, so no result was saved. Run it again whenever you like.",
    icon: Ban,
    rail: "bg-muted-foreground/60",
    accent: "text-foreground",
    tint: "bg-muted/40",
    edge: "border-border",
    tile: "bg-muted text-muted-foreground",
    scannerOutput: false,
  },
  timeout: {
    title: "The scan ran out of time",
    description:
      "It ran past its time limit and was stopped. A slow target is the usual cause. Try again, or run a Quick scan with fewer check families.",
    icon: Hourglass,
    rail: "bg-[hsl(var(--severity-medium))]",
    accent: "text-[hsl(var(--severity-medium))]",
    tint: "bg-[hsl(var(--severity-medium))]/5",
    edge: "border-[hsl(var(--severity-medium))]/30",
    tile: "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))]",
  },
  still_running: {
    title: "This scan is still running",
    description:
      "This page stopped waiting for it, but the scan keeps running on the server and the result will be in your History when it finishes. Starting it again would spend another scan.",
    icon: Clock,
    rail: "bg-primary",
    accent: "text-primary",
    tint: "bg-primary/5",
    edge: "border-primary/30",
    tile: "bg-primary/10 text-primary",
    scannerOutput: false,
  },
  generic: {
    title: "The scan did not finish",
    description:
      "The run stopped before results could be assembled. The scanner's own message is below and usually names the cause.",
    icon: ShieldX,
    rail: "bg-destructive",
    accent: "text-destructive",
    tint: "bg-destructive/5",
    edge: "border-destructive/30",
    tile: "bg-destructive/10 text-destructive",
  },
};

/**
 * Which screen a failure gets and what it is called. The page reads this to
 * announce the failure by name, so what a screen reader hears and what the
 * heading says are the same words from the same table.
 */
export function describeFailure(
  error: string,
  status?: number,
  code?: string,
  forcedKind?: ErrorKind,
): { kind: ErrorKind; title: string } {
  const kind = forcedKind ?? classifyError(error, status, code);
  return { kind, title: ERROR_META[kind].title };
}

// The reasonCode values the server sends (lib/scanner/access-refusal.ts),
// each a key under scan.refusal. Typed against the union so a renamed code
// fails the typecheck here rather than falling back to the generic text.
const REFUSAL_CODES: readonly string[] = [
  "BLOCKED_BY_ADMIN",
  "BLOCKED_BY_OWNER",
  "NOT_ON_ALLOWLIST",
  "RULES_UNAVAILABLE",
] satisfies readonly AccessRefusalCode[];

export function DashboardErrorState({
  error,
  details,
  url,
  status,
  code,
  reasonCode,
  rule,
  onRetry,
  onBack,
  forcedKind,
}: DashboardErrorStateProps) {
  const t = useTranslations("scan.refusal");
  const { copied, copy } = useCopyFeedback();
  const headingRef = useFocusOnMount<HTMLHeadingElement>();
  const { kind } = describeFailure(error, status, code, forcedKind);
  const meta = ERROR_META[kind];
  const Icon = meta.icon;
  const refusalKey =
    kind === "blocked" && reasonCode && REFUSAL_CODES.includes(reasonCode)
      ? reasonCode
      : null;
  const description = refusalKey ? t(refusalKey) : meta.description;

  function copyDetails() {
    const text = [
      `Error: ${error}`,
      url ? `URL: ${url}` : null,
      status ? `Status: ${status}` : null,
      details ? `\nDetails:\n${details}` : null,
    ]
      .filter(Boolean)
      .join("\n");
    copy(text);
  }

  return (
    <div className="pt-8">
      {/* The failure is what this screen is about, so it gets the verdict
          treatment: tone rail, tinted surface, toned edge, and a headline at
          the same weight a scan verdict gets. It used to be a neutral bg-card
          box with a text-base title, which is what a successful scan's summary
          also looked like. */}
      <div
        className={cn(
          "relative overflow-hidden rounded-xl border bg-card",
          meta.edge,
        )}
      >
        <span
          aria-hidden
          className={cn("pointer-events-none absolute inset-0", meta.tint)}
        />
        <span
          aria-hidden
          className={cn("absolute inset-y-0 left-0 w-1", meta.rail)}
        />
        <div className="relative flex flex-col gap-4 py-5 pl-5 pr-4 sm:py-6 sm:pl-6 sm:pr-5">
          <div className="flex items-start gap-3.5">
            <span
              aria-hidden
              className={cn(
                "flex h-11 w-11 shrink-0 items-center justify-center rounded-lg",
                meta.tile,
              )}
            >
              <Icon className="h-6 w-6" />
            </span>
            <div className="min-w-0 flex-1">
              {/* The page's h1 and the focus target. This state replaces
                  ScanHero, which owns the page's only h1, so a failed scan
                  used to leave the document without one; an sr-only copy of
                  this title filled the gap and made a screen reader say it
                  twice. Focus lands here because the control that started
                  the scan is gone, and a keyboard user otherwise has to Tab
                  down from the top of the page to reach Try again. */}
              <h1
                ref={headingRef}
                tabIndex={-1}
                className={cn(
                  "rounded-sm text-balance text-xl font-semibold leading-tight tracking-tight outline-hidden sm:text-2xl",
                  focus.ring,
                  meta.accent,
                )}
              >
                {meta.title}
              </h1>
              <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
                {description}
              </p>
            </div>
          </div>

          {/* Target line */}
          {url && (
            <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/40 px-3 py-2">
              <span className="min-w-0 flex-1 truncate font-mono text-xs text-foreground">
                {url}
              </span>
              {status !== undefined && (
                <span
                  className={cn(
                    "shrink-0 rounded-md px-1.5 py-0.5 font-mono text-[11px] tabular-nums",
                    status >= 500
                      ? "bg-destructive/10 text-destructive"
                      : status >= 400
                        ? "bg-[hsl(var(--severity-medium))]/10 text-[hsl(var(--severity-medium))]"
                        : "bg-muted text-muted-foreground",
                  )}
                >
                  HTTP {status}
                </span>
              )}
            </div>
          )}

          {kind === "blocked" && rule && (
            <InlineAlert tone="info" title={t("staffTitle")}>
              <p>
                {rule.type === "whitelist"
                  ? t("staffAllowlist")
                  : t("staffBlocklist", { value: rule.value ?? "" })}
              </p>
              {rule.reason && (
                <p className="mt-1 wrap-break-word">
                  {t("staffReason", { reason: rule.reason })}
                </p>
              )}
              <Link
                href={rule.adminUrl}
                className={cn(
                  "-my-1 mt-1 inline-block rounded-sm py-1 font-medium text-foreground underline underline-offset-4",
                  focus.ring,
                )}
              >
                {t("staffOpen")}
              </Link>
            </InlineAlert>
          )}

          {/* Raw message from the scanner */}
          {meta.scannerOutput !== false && (
            <div className="overflow-hidden rounded-md border border-border">
              <div className="flex items-center justify-between gap-2 border-b border-border bg-muted/40 px-3 py-1.5">
                <span className="text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
                  Scanner output
                </span>
                <button
                  type="button"
                  onClick={copyDetails}
                  aria-label="Copy error details"
                  className={cn(
                    "inline-flex min-h-6 shrink-0 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors",
                    copied
                      ? "text-[hsl(var(--success))]"
                      : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
                  )}
                >
                  {copied ? (
                    <>
                      <Check aria-hidden className="h-3 w-3" />
                      Copied
                    </>
                  ) : (
                    <>
                      <Copy aria-hidden className="h-3 w-3" />
                      Copy
                    </>
                  )}
                </button>
                <CopiedAnnouncement copied={copied} noun="error details" />
              </div>
              <p className="wrap-break-word px-3 py-2.5 font-mono text-xs leading-relaxed text-foreground">
                {error}
              </p>
              {details && (
                <details className="group border-t border-border">
                  <summary className="flex cursor-pointer list-none select-none items-center gap-1.5 px-3 py-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground">
                    <span
                      aria-hidden
                      className="inline-block transition-transform group-open:rotate-90"
                    >
                      &rsaquo;
                    </span>
                    Stack and request details
                  </summary>
                  <pre className="max-h-64 overflow-auto whitespace-pre-wrap wrap-break-word bg-muted/40 px-3 py-2 font-mono text-[11px] text-muted-foreground">
                    {details}
                  </pre>
                </details>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-2">
            {kind === "still_running" ? (
              // Not "Try again": that would start a second scan, and the first
              // is still using a slot and has already spent one of today's.
              <Button asChild className="h-9 gap-2">
                <Link href={ROUTES.HISTORY}>
                  <HistoryIcon aria-hidden className="h-4 w-4" />
                  View in History
                </Link>
              </Button>
            ) : (
              <Button onClick={onRetry} className="h-9 gap-2">
                <RotateCcw aria-hidden className="h-4 w-4" />
                Try again
              </Button>
            )}
            <Button
              onClick={onBack}
              variant="outline"
              className="h-9 gap-2 border-border/60 bg-muted/40"
            >
              <ArrowLeft aria-hidden className="h-4 w-4" />
              Back to scanner
            </Button>
            {(kind === "blocked" || kind === "server") && (
              <EmailLink
                address={SUPPORT_EMAIL}
                className="ml-auto rounded-sm text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
              >
                {/* No `reveal`: the address was spelled out mid-sentence here,
                    which is the one shape that cannot be swapped in cleanly. */}
                Think this is wrong? Mail us
              </EmailLink>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
