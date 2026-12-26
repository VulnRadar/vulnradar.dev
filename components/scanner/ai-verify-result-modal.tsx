"use client";

import {
  AlertTriangle,
  CheckCheck,
  HelpCircle,
  Loader2,
  XCircle,
} from "lucide-react";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useTranslations } from "next-intl";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import { cn } from "@/lib/ui/utils";
import {
  SEVERITY_ORDER,
  SEVERITY_TONE,
} from "@/components/scanner/severity-badge";
import { SeverityDistribution } from "@/components/scanner/severity-distribution";
import { Stat } from "@/components/scanner/scan-summary";
import type { Severity, Vulnerability } from "@/lib/scanner/types";
import type { AiVerificationOutcome } from "@/lib/ai/verify-findings";

interface AiVerifyResultModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** True while the /scan/verify request is in flight. */
  loading: boolean;
  /** Set when the request rejects; clears the result view in favour of this message. */
  error: string | null;
  /** The full, updated findings array once the request resolves. Null until then. */
  findings: Vulnerability[] | null;
  /** How many findings had no verdict yet when the check was kicked off, for the loading copy. */
  pendingCount: number;
  /**
   * Whether the pass actually ran, from the route.
   *
   * Without it this modal could only count verdicts, and no verdicts looks
   * identical whether the model read every finding and cleared them, or no AI
   * endpoint is configured, or the provider failed on every chunk. All three
   * drew the same green "AI didn't confirm any findings" card. On a security
   * tool, "we could not check" must never be dressed as "we checked".
   */
  outcome?: AiVerificationOutcome | null;
}

/**
 * Result of the on-demand "Verify with AI" scan action, shown once the
 * /scan/verify call resolves. Styled after ScanSummary's severity-accent
 * card (colored rail + SeverityDistribution) rather than a toast, since a
 * verification pass can surface exploitable findings worth real attention.
 */
export function AiVerifyResultModal({
  open,
  onOpenChange,
  loading,
  error,
  findings,
  pendingCount,
  outcome,
}: AiVerifyResultModalProps) {
  const t = useTranslations("result");
  const severityLabel = useSeverityLabel();
  const confirmed = findings?.filter((f) => f.aiVerdict === "confirmed") ?? [];
  const possibleFp =
    findings?.filter((f) => f.aiVerdict === "possible_fp").length ?? 0;
  const uncertain =
    findings?.filter((f) => f.aiVerdict === "uncertain").length ?? 0;
  const skipped = findings?.filter((f) => !f.aiVerdict).length ?? 0;

  const confirmedCounts = SEVERITY_ORDER.reduce(
    (acc, s) => {
      acc[s] = confirmed.filter((f) => f.severity === s).length;
      return acc;
    },
    {} as Record<Severity, number>,
  );
  const worstConfirmed = SEVERITY_ORDER.find((s) => confirmedCounts[s] > 0);

  let railClass = "bg-[hsl(var(--success))]";
  let textClass = "text-[hsl(var(--success))]";
  let headline = t("aivNoConfirm");
  let detail =
    possibleFp + uncertain > 0
      ? t("aivNoConfirmDetail")
      : t("aivNoVerdictDetail");

  // The pass did not happen. Reported before anything is counted, because a
  // count of zero verdicts is exactly what a successful all-clear looks like.
  //
  // A pass starts once the account can cover one finding against an empty
  // page, so an account with less left than this page needs is let in and
  // then stops before the first call. That is the allowance, not an outage,
  // and "try again in a minute" would send it straight back into the same
  // stop.
  const didNotRun =
    outcome != null &&
    outcome.attempted > 0 &&
    (!outcome.configured || outcome.verdicts === 0);
  if (didNotRun) {
    railClass = "bg-[hsl(var(--warning))]";
    textClass = "text-[hsl(var(--warning))]";
    headline = t("aivNotRun");
    detail = !outcome.configured
      ? t("aivNotConfigured")
      : outcome.rateLimited
        ? t("aivRateLimited")
        : outcome.budgetExhausted
          ? t("aivBudget")
          : (outcome.message ?? t("aivNoAnswer"));
  }

  // Some findings were judged before the provider started refusing or the
  // allowance ran out. The result above is real, but it covers only part of
  // the scan, and saying nothing would let the unchecked rest read as cleared.
  const partialNote =
    outcome && !didNotRun
      ? outcome.rateLimited
        ? t("aivPartialRate", {
            verdicts: outcome.verdicts,
            attempted: outcome.attempted,
          })
        : outcome.budgetExhausted
          ? t("aivPartialBudget", {
              verdicts: outcome.verdicts,
              attempted: outcome.attempted,
            })
          : null
      : null;

  // Why the findings without a verdict have none. Each one was put down to a
  // timeout, so a pass the provider or the allowance stopped told the user to
  // run it again straight into the same refusal.
  const unchecked = outcome?.rateLimited
    ? {
        label: t("aivNotChecked"),
        note: t("aivSkippedRate", { count: skipped }),
      }
    : outcome?.budgetExhausted
      ? {
          label: t("aivNotChecked"),
          note: t("aivSkippedBudget", { count: skipped }),
        }
      : {
          label: t("aivRanOut"),
          note: t("aivSkippedTime", { count: skipped }),
        };

  if (didNotRun) {
    // Nothing below applies: there are no verdicts to describe.
  } else if (worstConfirmed === "critical" || worstConfirmed === "high") {
    const tone = SEVERITY_TONE[worstConfirmed];
    railClass = tone.solid;
    textClass = tone.text;
    headline = t("aivConfirmedExploitable");
    detail = t("aivConfirmedExploitableDetail", {
      count: confirmed.length,
      severity: severityLabel(worstConfirmed),
    });
  } else if (confirmed.length > 0) {
    railClass = SEVERITY_TONE.medium.solid;
    textClass = SEVERITY_TONE.medium.text;
    headline = t("aivConfirmedWorth");
    detail = t("aivConfirmedWorthDetail", { count: confirmed.length });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {/* variant="shell": the panel clips on both axes (which is what keeps the
          full-bleed severity rail inside the rounded corners) while the body
          band scrolls on its own. The old p-0 + overflow-x-hidden pairing had
          to cancel the padded tier's overflow-y-auto to do the first, so the
          4-up Stat row (three or four rows at 375px) and the skipped-findings
          note past max-h were cut off with no way to reach them. */}
      <DialogContent variant="shell" size="md">
        {loading ? (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2.5">
                <Loader2
                  aria-hidden
                  className="h-4 w-4 shrink-0 animate-spin text-primary"
                />
                <DialogTitle>{t("aivChecking")}</DialogTitle>
              </div>
            </DialogHeader>
            <DialogBody>
              <DialogDescription>
                {t("aivCheckingBody", { count: pendingCount })}
              </DialogDescription>
            </DialogBody>
          </>
        ) : error ? (
          <>
            <DialogHeader>
              <div className="flex items-center gap-2.5">
                <AlertTriangle
                  className="h-4 w-4 shrink-0 text-destructive"
                  aria-hidden="true"
                />
                <DialogTitle>{t("aivFailed")}</DialogTitle>
              </div>
            </DialogHeader>
            <DialogBody>
              <DialogDescription>{error}</DialogDescription>
            </DialogBody>
          </>
        ) : findings ? (
          <>
            {/* The headline is the coloured h2 in the card below, so the header
                band would only repeat it. It stays sr-only to name the dialog. */}
            <DialogHeader className="sr-only">
              <DialogTitle>{headline}</DialogTitle>
              <DialogDescription>{detail}</DialogDescription>
            </DialogHeader>
            <DialogBody className="p-0">
              {/* Mirrors ScanSummary's card anatomy (rail + headline/detail next
                to SeverityDistribution, then a divided stat-bar row) so this
                reads as the same kind of result, not a different component. */}
              <div className="relative">
                <span
                  aria-hidden
                  className={cn("absolute inset-y-0 left-0 w-1", railClass)}
                />
                <div className="grid grid-cols-1 gap-5 py-4 pl-5 pr-4 sm:py-5 sm:pl-6 sm:pr-5 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-6">
                  <div className="flex flex-col gap-1.5">
                    <h2
                      className={cn(
                        "text-base font-semibold leading-tight sm:text-lg",
                        textClass,
                      )}
                    >
                      {headline}
                    </h2>
                    <p className="text-sm leading-relaxed text-muted-foreground">
                      {detail}
                    </p>
                    {partialNote && (
                      <p className="text-xs leading-relaxed text-[hsl(var(--warning))]">
                        {partialNote}
                      </p>
                    )}
                  </div>
                  {confirmed.length > 0 && (
                    <SeverityDistribution counts={confirmedCounts} />
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-stretch divide-x divide-border border-t border-border bg-muted/30">
                <Stat
                  label={t("aivConfirmed")}
                  value={String(confirmed.length)}
                  icon={CheckCheck}
                  tone="primary"
                />
                <Stat
                  label={t("aivPossibleFp")}
                  value={String(possibleFp)}
                  icon={XCircle}
                  tone="muted"
                />
                <Stat
                  label={t("aivNeedsHuman")}
                  value={String(uncertain)}
                  icon={HelpCircle}
                  tone="muted"
                />
                {skipped > 0 && (
                  <Stat
                    label={unchecked.label}
                    value={String(skipped)}
                    icon={AlertTriangle}
                    tone="orange"
                  />
                )}
              </div>

              {skipped > 0 && (
                <p className="px-5 py-3 text-xs text-muted-foreground">
                  {unchecked.note}
                </p>
              )}
            </DialogBody>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  );
}
