"use client";

import { useId, useState } from "react";
import {
  ChevronDown,
  ShieldAlert,
  ShieldCheck,
  ShieldQuestion,
} from "lucide-react";
import { useTranslations } from "next-intl";
import type {
  ThreatIntelSource,
  ThreatIntelSummary,
} from "@/lib/scanner/reputation-lookup";
import { cn } from "@/lib/ui/utils";
import { LeadingIcon } from "@/components/shared/leading-icon";

interface ThreatIntelPanelProps {
  threatIntel?: ThreatIntelSummary | null;
}

/**
 * "Threat intelligence" panel: the result of the multi-source reputation
 * lookup (lib/scanner/reputation-lookup.ts). Read-only and collapsible,
 * mirroring PortScanPanel's styling. Shows every source that was checked and
 * what each said, keeping "unavailable" visually distinct from "clean" so a
 * source that could not be reached is never mistaken for a clean verdict. A
 * host actually listed by a source also raises a real reputation finding in
 * the list above; this panel is the structured "what was checked" companion.
 *
 * Renders nothing when there is no summary, exactly like the DNS/port panels
 * do when their capture was absent.
 */
export function ThreatIntelPanel({ threatIntel }: ThreatIntelPanelProps) {
  const t = useTranslations("result");
  const panelId = useId();
  const [expanded, setExpanded] = useState(false);

  if (!threatIntel || threatIntel.sources.length === 0) return null;

  const { sources, flaggedCount, reachableCount } = threatIntel;
  const headline =
    flaggedCount > 0
      ? t("tiFlagged", { count: flaggedCount })
      : reachableCount > 0
        ? t("tiNoneFlagged")
        : t("tiNotReachable");

  return (
    <div className="overflow-hidden">
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        aria-expanded={expanded}
        aria-controls={panelId}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-muted/40 focus-visible:bg-muted/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <ShieldAlert
          aria-hidden
          className="h-4 w-4 shrink-0 text-muted-foreground"
        />
        {/* Same shape as components/scanner/software-inventory-panel.tsx's
            header and for the same reason: with every other child shrink-0
            and the card overflow-hidden, this row measured about 363px
            against the ~343 a 375px phone has, so the headline and the
            chevron were clipped away entirely and the panel looked like it
            had nothing to expand. The source count (repeated in the body
            below) is hidden under sm, and the row wraps instead of the title
            truncating: "Threat intelligence" is our own label, and clipping a
            heading we wrote to buy width for a badge is a bad trade. */}
        <span className="min-w-0 flex-1 text-sm font-medium text-foreground">
          {t("tiTitle")}
        </span>
        <span
          className={cn(
            "shrink-0 text-xs font-medium",
            flaggedCount > 0
              ? "text-[hsl(var(--severity-high))]"
              : reachableCount > 0
                ? "text-[hsl(var(--success))]"
                : "text-muted-foreground",
          )}
        >
          {headline}
        </span>
        <span className="hidden shrink-0 text-xs tabular-nums text-muted-foreground @xl:inline">
          {t("tiChecked", {
            reachable: reachableCount,
            total: sources.length,
          })}
        </span>
        <ChevronDown
          aria-hidden
          className={cn(
            "h-4 w-4 shrink-0 text-muted-foreground transition-transform",
            expanded && "rotate-180",
          )}
        />
      </button>

      {expanded && (
        <div id={panelId} className="border-t border-border">
          <div className="sticky top-0 flex items-center gap-2 bg-muted/40 px-4 py-1.5 backdrop-blur-sm">
            {/* min-w-0 + truncate: a hostname is one unbreakable token, so
                without them a long host pushed the summary line beside it out
                of the card, which is overflow-hidden. Matches the same bar in
                components/scanner/dns-records-panel.tsx. */}
            <span className="min-w-0 truncate font-mono text-[11px] font-semibold uppercase tracking-wide text-primary">
              {threatIntel.host}
            </span>
            <span className="text-[11px] tabular-nums text-muted-foreground">
              {flaggedCount > 0
                ? t("tiSummaryFlagged", { count: flaggedCount })
                : reachableCount > 0
                  ? t("tiSummaryNone")
                  : t("tiSummaryUnreachable")}
            </span>
          </div>

          <div className="divide-y divide-border/50">
            {sources.map((s) => (
              <SourceRow key={s.source} source={s} />
            ))}
          </div>

          <p className="border-t border-border px-4 py-2 text-[11px] leading-relaxed text-muted-foreground">
            {t("tiNote")}
          </p>
        </div>
      )}
    </div>
  );
}

function SourceRow({ source }: { source: ThreatIntelSource }) {
  const t = useTranslations("result");
  const { Icon, tone, label: verdictLabel } = VERDICT_META[source.verdict];
  // A missing or refused key is the operator's to fix, so it says so rather
  // than reading like an outage.
  const label = source.reason ? REASON_LABEL[source.reason] : verdictLabel;
  const isFlagged = source.verdict === "flagged";
  return (
    <div className="flex items-start gap-2.5 px-4 py-2">
      <LeadingIcon line="xs" icon={Icon} className={tone} />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <span className="text-xs font-medium text-foreground">
            {source.source}
          </span>
          <span className={cn("text-[11px] font-medium", tone)}>
            {t(label)}
          </span>
        </div>
        {isFlagged && source.categories && source.categories.length > 0 && (
          <div className="mt-1 flex flex-wrap gap-1">
            {source.categories.map((c) => (
              <span
                key={c}
                className="rounded-md border border-[hsl(var(--severity-high))]/30 bg-[hsl(var(--severity-high))]/10 px-1.5 py-0.5 font-mono text-[11px] text-[hsl(var(--severity-high))]"
              >
                {c}
              </span>
            ))}
          </div>
        )}
        {source.detail && (
          <p
            className="mt-0.5 truncate text-[11px] text-muted-foreground"
            title={source.detail}
          >
            {source.detail}
          </p>
        )}
      </div>
    </div>
  );
}

const REASON_LABEL = {
  "needs-key": "tiVerdictNeedsKey",
  "key-rejected": "tiVerdictKeyRejected",
} as const;

const VERDICT_META = {
  flagged: {
    Icon: ShieldAlert,
    tone: "text-[hsl(var(--severity-high))]",
    label: "tiVerdictFlagged",
  },
  clean: {
    Icon: ShieldCheck,
    tone: "text-[hsl(var(--success))]",
    label: "tiVerdictClean",
  },
  unavailable: {
    Icon: ShieldQuestion,
    tone: "text-muted-foreground",
    label: "tiVerdictUnavailable",
  },
} as const;
