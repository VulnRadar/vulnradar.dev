"use client";

import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { plural } from "@/lib/ui/plural";
import type { CompareActions } from "./compare-actions-menu";
import {
  type DiffResult,
  formatDate,
  formatTime,
  getRelativeTime,
} from "./compare-types";
import { UrlDisplay } from "./compare-url-display";

function ScanFacts({
  tag,
  scan,
  primary = false,
}: {
  tag: string;
  scan: DiffResult["scanA"];
  primary?: boolean;
}) {
  return (
    <div className="min-w-0">
      <p className="m-0 flex items-center gap-2">
        <span
          className={cn(
            "rounded-md border px-1.5 py-0.5 text-[11px]",
            primary
              ? "border-primary/30 bg-primary/10 text-primary"
              : "border-border text-muted-foreground",
          )}
        >
          {tag}
        </span>
        <span className="text-xs text-muted-foreground">
          {getRelativeTime(scan.scanned_at)}
        </span>
      </p>
      <UrlDisplay url={scan.url} className="mt-2" />
      <p className="m-0 mt-1 text-[13px]">
        <b className="font-semibold tabular-nums">{scan.findings_count}</b>{" "}
        {plural(scan.findings_count, "finding")}{" "}
        <span className="text-muted-foreground">
          {formatDate(scan.scanned_at)} at {formatTime(scan.scanned_at)}
        </span>
      </p>
    </div>
  );
}

function ActionRow({
  label,
  verb,
  onClick,
}: {
  label: string;
  verb: string;
  onClick: () => void;
}) {
  return (
    <li className="flex items-center justify-between gap-3 border-t border-border/50 py-1 text-[13.5px] first:border-t-0">
      <span>{label}</span>
      <button
        type="button"
        onClick={onClick}
        aria-label={`${label}: ${verb}`}
        className={cn(
          "-mr-2 rounded-sm px-2 py-2 text-primary hover:underline",
          focus.ring,
        )}
      >
        {verb}
      </button>
    </li>
  );
}

/**
 * The right rail of a finished comparison: the two scans it diffed, and the
 * same actions as the header menu laid out as a list, so each one is findable
 * without opening a menu. Below 1024px it drops under the findings.
 */
export function CompareRail({
  result,
  actions,
  onPickDifferent,
}: {
  result: DiffResult;
  actions: CompareActions;
  onPickDifferent: () => void;
}) {
  return (
    <aside
      data-skeleton-section="rail"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="px-4 py-4 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          The two scans
        </h2>
        <div className="mt-3 space-y-3">
          <ScanFacts tag="base" scan={result.scanA} />
          <hr className="m-0 border-0 border-t border-border/50" />
          <ScanFacts tag="against" scan={result.scanB} primary />
        </div>
      </div>
      <div className="border-t border-border px-4 py-4 sm:px-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          Actions
        </h2>
        <ul className="m-0 mt-2 list-none p-0">
          <ActionRow
            label="Export diff as JSON"
            verb="Download"
            onClick={actions.exportJson}
          />
          <ActionRow
            label="Export diff as CSV"
            verb="Download"
            onClick={actions.exportCsv}
          />
          <ActionRow
            label="Copy comparison link"
            verb={actions.copied ? "Copied" : "Copy"}
            onClick={actions.copyLink}
          />
          <ActionRow
            label="Pick different scans"
            verb="Back"
            onClick={onPickDifferent}
          />
        </ul>
      </div>
    </aside>
  );
}
