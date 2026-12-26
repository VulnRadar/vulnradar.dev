"use client";

import {
  ExternalLink,
  RefreshCw,
  Terminal,
  Globe,
  CircleCheck,
  TriangleAlert,
  Loader2,
  MoreHorizontal,
  ChevronRight,
  AlertTriangle,
} from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn, safeHref } from "@/lib/ui/utils";
import { openLink } from "@/components/shared/outside-link";
import { tourAnchor } from "@/lib/tour/anchors";
import { useFormatters } from "@/lib/i18n/hooks";
import { useSeverityWord } from "@/lib/i18n/severity-hooks";
import { useNow } from "@/lib/ui/clock";
import { SEVERITY_LEVELS } from "@/lib/config/client-constants";
import { severityTone } from "@/components/scanner/severity-badge";
import {
  rowTypeKey,
  targetTypeKey,
  type RowWithType,
} from "@/components/scanner/target-type";
import { SeverityPill } from "./severity-pill";
import { ScanTags } from "./scan-tags";
import {
  type ScanRecord,
  getDomain,
  displayUrl,
  isRecentScan,
  scanRowState,
  type TagMutationResult,
} from "./history-types";

interface HistoryScanRowProps {
  scan: ScanRecord;
  onView: (scan: ScanRecord) => void;
  onRescan: (scan: ScanRecord) => void;
  onAddTag: (scanId: string | number, tag: string) => TagMutationResult;
  onRemoveTag: (scanId: string | number, tag: string) => TagMutationResult;
  rescanning: boolean;
  /** Select mode: a checkbox leads the row and a click selects, not opens. */
  selecting?: boolean;
  selected?: boolean;
  onSelectedChange?: (selected: boolean) => void;
}

export function HistoryScanRow({
  scan,
  onView,
  onRescan,
  onAddTag,
  onRemoveTag,
  rescanning,
  selecting = false,
  selected = false,
  onSelectedChange,
}: HistoryScanRowProps) {
  const th = useTranslations("history");
  const fmt = useFormatters();
  const severityWord = useSeverityWord();
  const now = useNow();
  const scannedTitle = fmt.dateTime(scan.scannedAt) ?? th("unknownDate");
  const scannedAgo = fmt.relativeTime(scan.scannedAt, now) ?? th("unknownDate");
  // The type column: a short label, or a dash for a scan that was never
  // classified. The source (web or API key) moved to the icon's tooltip.
  const typeKey = rowTypeKey(scan as ScanRecord & RowWithType);
  const typeLabel = typeKey
    ? th(`type${typeKey === "repo" ? "Repo" : targetTypeKey(typeKey)}`)
    : null;
  const domain = getDomain(scan.url);
  const fullDisplay = displayUrl(scan.url);
  const path = fullDisplay.startsWith(domain)
    ? fullDisplay.slice(domain.length)
    : "";

  // A scan_history row exists as 'pending' with zero findings and zero
  // duration before any work starts, so "findingsCount === 0" answered
  // "clean?" for a scan that had not run, had been abandoned, or had failed
  // outright. On a security scanner those must never look the same, so the
  // state comes from sh.status first (see scanRowState).
  const state = scanRowState(scan);
  const isClean = state === "clean";
  const isRunning = state === "running";
  const isCancelled = state === "cancelled";
  const isPartial = state === "partial";
  const isUnfinished = state === "unfinished" || isCancelled || isPartial;
  const unfinishedLabel = isCancelled
    ? th("stateCancelled")
    : isPartial
      ? th("statePartial")
      : th("stateUnfinished");
  // Every non-result state borrows ScanSummary's partial-verdict hue rather
  // than inventing another palette: an incomplete scan is a warning, not a
  // severity. "Partly checked" is one of them because the scan finished with
  // nothing found but never looked at part of the host, which is not "Clean".
  const inconclusive = isRunning || isUnfinished;
  const summary = scan.summary || {};
  const critical = summary.critical || 0;
  const high = summary.high || 0;
  const medium = summary.medium || 0;
  const low = summary.low || 0;
  const info = summary.info || 0;
  const worst =
    critical > 0
      ? "critical"
      : high > 0
        ? "high"
        : medium > 0
          ? "medium"
          : low > 0
            ? "low"
            : "info";

  const worstCount =
    critical > 0
      ? critical
      : high > 0
        ? high
        : medium > 0
          ? medium
          : low > 0
            ? low
            : info;

  const tone = severityTone(worst);

  // Recency is half of what makes a row worth opening, and it was rendered as
  // muted micro-text identical on a scan from ten minutes ago and one from
  // last March. A scan inside the last day gets full-strength text: the
  // difference in weight is the signal, and the exact time stays in the title.
  const recent = isRecentScan(scan.scannedAt);

  // The other half is severity, and in a list of fifty rows a 2px rail plus a
  // small coloured pill was not enough to make "this one has a critical" jump
  // out at a glance. Rows whose worst finding is critical or high get a faint
  // wash of that severity. Held at /5 for the same contrast reason as
  // SEVERITY_TONE.panel, and the hover/focus background replaces it outright
  // rather than compositing, so the pointed-at row still reads as pointed at.
  const isLoud = state === "findings" && (critical > 0 || high > 0);

  // The row is a plain container, not role="button". It used to be one, with
  // the tag chips' remove buttons, the add-tag input and the actions menu
  // nested inside it, and a button's children are presentational: a screen
  // reader read each row as one long button named after all of its contents,
  // and depending on the AT the controls inside were flattened away. Now the
  // URL is the button, its ::after stretches over the whole row so a click
  // anywhere still opens the scan, and everything else is a SIBLING that
  // lifts itself above that overlay with z-10 (`isolate` keeps those z-10s
  // inside this row instead of competing with the page's own layers).
  return (
    <div
      {...tourAnchor("historyRow")}
      className={cn(
        "group relative isolate flex flex-col gap-3 border-l-2 border-transparent py-3.5 pl-4 pr-16 sm:pr-4 transition-colors hover:bg-muted/30 focus-within:bg-muted/30 sm:grid sm:grid-cols-[auto_minmax(0,1fr)_auto_auto_48px] lg:grid-cols-[auto_1fr_auto_auto_auto_auto] sm:items-center sm:gap-4",
        isLoud && tone.panel,
        selected && "bg-muted/50",
      )}
      style={{
        borderLeftColor: inconclusive
          ? "hsl(var(--warning))"
          : isClean
            ? "hsl(var(--success))"
            : `hsl(var(--severity-${worst}))`,
      }}
    >
      {/* Icon chip + URL + tags. `sm:contents` unwraps this at sm+ so the
          icon and the URL block become two separate grid cells that line up
          under the header's spacer and "Target" columns, instead of both
          sharing one auto-sized column the header doesn't account for. */}
      <div className="flex items-center gap-3 sm:contents">
        {/* The checkbox shares the icon chip's grid cell, so select mode adds
            no track to the row's templates. */}
        <div className="flex shrink-0 items-center gap-2.5">
          {selecting && (
            <label className="relative z-10 -m-1 flex cursor-pointer items-center p-1">
              <Checkbox
                checked={selected}
                onCheckedChange={(on) => onSelectedChange?.(on === true)}
                aria-label={th("selectRowLabel", { domain })}
              />
            </label>
          )}
          <div
            title={scan.source === "api" ? th("sourceApi") : th("sourceWeb")}
            className={cn(
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-md",
              inconclusive
                ? "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))]"
                : isClean
                  ? "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]"
                  : cn(tone.surface, tone.text),
            )}
          >
            {isUnfinished ? (
              <TriangleAlert className="h-4 w-4" />
            ) : isRunning ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : isClean ? (
              <CircleCheck className="h-4 w-4" />
            ) : scan.source === "api" ? (
              <Terminal className="h-4 w-4" />
            ) : (
              <Globe className="h-4 w-4" />
            )}
          </div>
        </div>

        {/* URL + Tags */}
        <div className="flex flex-col gap-1 min-w-0 flex-1">
          {/* The one control that opens the scan. Its name is the URL, which
              is what a sighted user clicks and what "label in name" asks the
              accessible name to contain. The overlay is the button's own
              ::after, anchored to the row (nothing between them is
              positioned), so the focus ring is drawn on the pseudo-element
              and spans the row the way the old row-level ring did. The
              pointer cursor is explicit because buttons are cursor:default.

              The partial hint is this button's title, not the pill's: the
              overlay is what the pointer hits anywhere in the row, so a title
              on the pill beneath it would never show. As the button's
              description it also reaches a screen reader on the one control
              that gets focus. */}
          <button
            type="button"
            title={isPartial ? th("partialHint") : undefined}
            onClick={() =>
              selecting ? onSelectedChange?.(!selected) : onView(scan)
            }
            aria-pressed={selecting ? selected : undefined}
            className="-my-1 flex w-full min-w-0 cursor-pointer items-center gap-2 py-1 text-left outline-hidden after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring"
          >
            <span className="max-w-full shrink-0 truncate font-mono text-sm font-medium text-foreground sm:max-w-[55%]">
              {domain}
            </span>
            {path && (
              <span className="hidden min-w-0 flex-1 truncate font-mono text-[11px] text-muted-foreground sm:inline">
                · {path}
              </span>
            )}
          </button>
          <span className="text-[11px] text-muted-foreground truncate font-mono sm:hidden">
            {fullDisplay}
          </span>
          {scan.crawlPage && (
            <span className="text-[11px] text-muted-foreground">
              {th("crawlPageRow")}
            </span>
          )}

          {/* Tags row. A sibling of the button above, not a child: its own
              buttons and input lift themselves over the overlay. */}
          <ScanTags
            scanId={scan.id}
            tags={scan.tags ?? []}
            onAdd={onAddTag}
            onRemove={onRemoveTag}
            className="mt-0.5"
          />
        </div>
      </div>

      {/* Type - lg and up only. Plain small caps, not a bordered badge: it is
          context for the severity counts beside it, not a second verdict. An
          unclassified scan shows a dash that a screen reader reads aloud. */}
      <div className="hidden lg:flex items-center justify-center w-20">
        <span
          data-history-type
          className="truncate text-[10px] font-semibold uppercase tracking-wider text-muted-foreground"
        >
          {typeLabel ?? (
            <span role="img" aria-label={th("typeNone")}>
              -
            </span>
          )}
        </span>
      </div>

      {/* Severity pills - desktop */}
      <div className="hidden sm:flex items-center justify-center gap-1 w-32 lg:w-40">
        {inconclusive ? (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(var(--warning))]/25 bg-[hsl(var(--warning))]/10 px-2.5 py-1 text-xs font-semibold text-[hsl(var(--warning))]">
            {isUnfinished ? (
              <TriangleAlert className="h-3 w-3" />
            ) : (
              <Loader2 className="h-3 w-3 animate-spin" />
            )}
            {isUnfinished ? unfinishedLabel : th("stateRunning")}
          </span>
        ) : isClean ? (
          <span className="inline-flex items-center gap-1.5 rounded-md border border-[hsl(var(--success))]/20 bg-[hsl(var(--success))]/10 px-2.5 py-1 text-xs font-semibold text-[hsl(var(--success))]">
            <CircleCheck className="h-3 w-3" />
            {th("clean")}
          </span>
        ) : (
          <div className="flex items-center gap-1 flex-wrap justify-center">
            {critical > 0 && (
              <SeverityPill
                severity={SEVERITY_LEVELS.CRITICAL}
                count={critical}
              />
            )}
            {high > 0 && (
              <SeverityPill severity={SEVERITY_LEVELS.HIGH} count={high} />
            )}
            {medium > 0 && (
              <SeverityPill severity={SEVERITY_LEVELS.MEDIUM} count={medium} />
            )}
            {low > 0 && (
              <SeverityPill severity={SEVERITY_LEVELS.LOW} count={low} />
            )}
            {info > 0 && (
              <SeverityPill severity={SEVERITY_LEVELS.INFO} count={info} />
            )}
            {!critical && !high && !medium && !low && !info && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <AlertTriangle className="h-3 w-3" />
                {scan.findingsCount}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Time - desktop only */}
      <div className="hidden sm:flex items-center justify-end w-20">
        <span
          className={cn(
            "text-xs tabular-nums",
            recent ? "font-medium text-foreground" : "text-muted-foreground",
          )}
          title={scannedTitle}
        >
          {scannedAgo}
        </span>
      </div>

      {/* Actions. This used to be `hidden sm:flex`, so on a phone the row had
          no actions at all: no rescan, no open-URL, no view-details, only the
          row body. And above sm the trigger was opacity-0 until hover, which
          a touch device never produces. Both are fixed by rendering it at
          every width and only hiding it behind hover from sm up, which is
          what components/shares/shares-row.tsx already does. On mobile it
          sits in its own absolutely-positioned corner so it does not disturb
          the stacked layout. z-10 lifts it over the URL button's overlay; it
          is a sibling of that button, so no click on it can also open the
          scan and nothing here needs stopPropagation. */}
      <div className="absolute right-3 top-3 z-10 flex items-center justify-end sm:static sm:w-12 sm:shrink-0">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={th("rowActionsLabel")}
              className="h-11 w-11 p-0 transition-opacity sm:h-8 sm:w-8 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 sm:focus-visible:opacity-100 sm:data-[state=open]:opacity-100"
            >
              <MoreHorizontal className="h-4 w-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem onClick={() => onView(scan)}>
              <ChevronRight className="h-3.5 w-3.5 mr-2" />
              {th("rowViewDetails")}
            </DropdownMenuItem>
            <DropdownMenuItem
              disabled={rescanning}
              onClick={() => {
                if (rescanning) return;
                onRescan(scan);
              }}
            >
              <RefreshCw
                className={cn("h-3.5 w-3.5 mr-2", rescanning && "animate-spin")}
              />
              {rescanning ? th("rescanning") : th("rescan")}
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => openLink(safeHref(scan.url))}>
              <ExternalLink className="h-3.5 w-3.5 mr-2" />
              {th("rowOpenUrl")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      {/* Mobile: meta row. The findings total alone did not say whether a row
          was worth opening, so the worst severity present is named beside it:
          "3 findings, worst high" is a triage signal, "3 findings" is not. */}
      <div className="flex sm:hidden items-center justify-between gap-2 text-xs text-muted-foreground ml-12">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
          {typeLabel ?? (
            <span role="img" aria-label={th("typeNone")}>
              -
            </span>
          )}
        </span>
        <span
          className={cn(
            "tabular-nums",
            recent && "font-medium text-foreground",
          )}
          title={scannedTitle}
        >
          {scannedAgo}
        </span>
        {inconclusive ? (
          <span className="flex items-center gap-1 font-medium text-[hsl(var(--warning))]">
            {isUnfinished ? (
              <TriangleAlert className="h-3 w-3" />
            ) : (
              <Loader2 className="h-3 w-3 animate-spin" />
            )}
            {isUnfinished ? unfinishedLabel : th("stateRunning")}
          </span>
        ) : isClean ? (
          <span className="flex items-center gap-1 text-[hsl(var(--success))]">
            <CircleCheck className="h-3 w-3" />
            {th("clean")}
          </span>
        ) : (
          <span className={cn("font-medium", tone.text)}>
            {worstCount > 0
              ? th("rowFindingsWorst", {
                  count: scan.findingsCount,
                  worstCount,
                  worst: severityWord(worst, worstCount),
                })
              : th("rowFindings", { count: scan.findingsCount })}
          </span>
        )}
      </div>
    </div>
  );
}
