"use client";

import { useId, useState } from "react";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { severityTone } from "@/components/scanner/severity-badge";
import { type DiffResult } from "./compare-types";

interface CompareFindingsListProps {
  diff: DiffResult["diff"];
}

type Variant = "added" | "removed" | "unchanged" | "changed";

const SYMBOL: Record<Variant, string> = {
  added: "+",
  removed: "-",
  changed: "~",
  unchanged: "=",
};

function FindingRow({
  title,
  severity,
  variant,
  previousSeverity,
}: {
  title: string;
  severity: string;
  previousSeverity?: string;
  variant: Variant;
}) {
  const tone = severityTone(severity);
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-0.5 px-4 py-2.5 text-[13.5px] sm:px-5">
      <span
        aria-hidden
        className={cn(
          "w-4 shrink-0 text-center font-bold",
          variant === "added" && "text-destructive",
          variant === "removed" && "text-[hsl(var(--success))]",
          (variant === "changed" || variant === "unchanged") &&
            "text-muted-foreground",
        )}
      >
        {SYMBOL[variant]}
      </span>
      {/* A finding title is one of our own check names, so the row is sized to
          hold it rather than clipped to fit: reading which findings moved is
          the whole job of this list. */}
      <span
        className={cn(
          "min-w-0 flex-1 basis-[calc(100%-6.5rem)] leading-snug sm:basis-0",
          variant === "unchanged" && "text-muted-foreground",
        )}
      >
        {title}
      </span>
      {previousSeverity ? (
        <span className="whitespace-nowrap text-[12.5px] text-muted-foreground">
          {severityTone(previousSeverity).label} to{" "}
          <b className={cn("font-semibold", tone.text)}>{tone.label}</b>
        </span>
      ) : (
        <span
          className={cn(
            "rounded-md px-1.5 py-0.5 text-[11.5px] font-semibold",
            tone.surface,
            tone.text,
          )}
        >
          {tone.label}
        </span>
      )}
    </li>
  );
}

function Group({
  heading,
  count,
  tone,
  variant,
  items,
}: {
  heading: string;
  count: number;
  tone: string;
  variant: Variant;
  items: { title: string; severity: string; previousSeverity?: string }[];
}) {
  return (
    <>
      <div className="flex items-baseline gap-2.5 border-t border-border px-4 pb-1.5 pt-2.5 first:border-t-0 sm:px-5">
        <h3 className={cn("text-sm font-semibold", tone)}>{heading}</h3>
        <span className="text-[13px] tabular-nums text-muted-foreground">
          {count}
        </span>
      </div>
      <ul className="m-0 list-none p-0">
        {items.map((f, i) => (
          <FindingRow
            key={`${f.title}-${i}`}
            title={f.title}
            severity={f.severity}
            previousSeverity={f.previousSeverity}
            variant={variant}
          />
        ))}
      </ul>
    </>
  );
}

/**
 * New, fixed and severity-changed findings in one panel, and the unchanged
 * ones behind a Show control: a host that has had twelve findings for a year
 * should not bury the three that moved. The unchanged list is still the whole
 * list when it is open.
 */
export function CompareFindingsList({ diff }: CompareFindingsListProps) {
  const [showUnchanged, setShowUnchanged] = useState(false);
  const unchangedId = useId();
  const moved =
    diff.added.length + diff.removed.length + diff.changed.length > 0;

  return (
    <section
      data-skeleton-section="findings"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <h2 className="sr-only">Findings</h2>
      {!moved && (
        <div className="px-4 py-4 sm:px-5">
          <p className="text-sm font-semibold text-foreground">Nothing moved</p>
          <p className="mt-1 text-sm leading-relaxed text-muted-foreground">
            Both scans returned the same findings. Nothing was introduced and
            nothing was closed between them.
          </p>
        </div>
      )}

      {diff.added.length > 0 && (
        <Group
          heading="New"
          count={diff.added.length}
          tone="text-destructive"
          variant="added"
          items={diff.added}
        />
      )}

      {diff.removed.length > 0 && (
        <Group
          heading="Fixed"
          count={diff.removed.length}
          tone="text-[hsl(var(--success))]"
          variant="removed"
          items={diff.removed}
        />
      )}

      {diff.changed.length > 0 && (
        <Group
          heading="Severity changed"
          count={diff.changed.length}
          tone="text-foreground"
          variant="changed"
          items={diff.changed}
        />
      )}

      {diff.unchanged.length > 0 && (
        <>
          <div
            className={cn(
              "flex items-baseline gap-2.5 px-4 py-2.5 sm:px-5",
              moved && "border-t border-border",
            )}
          >
            <h3 className="text-sm font-semibold text-foreground">Unchanged</h3>
            <span className="text-[13px] text-muted-foreground">
              {diff.unchanged.length}
              {showUnchanged ? "" : ", shown collapsed"}
            </span>
            <button
              type="button"
              onClick={() => setShowUnchanged((open) => !open)}
              aria-expanded={showUnchanged}
              aria-controls={unchangedId}
              className={cn(
                "-my-1.5 ml-auto rounded-sm py-1.5 text-[13px] text-primary transition-colors hover:underline",
                focus.ring,
              )}
            >
              {showUnchanged ? "Hide" : "Show"}
            </button>
          </div>
          <ul
            id={unchangedId}
            hidden={!showUnchanged}
            className="m-0 max-h-[320px] list-none overflow-y-auto p-0"
          >
            {diff.unchanged.map((f, i) => (
              <FindingRow
                key={`${f.title}-${i}`}
                title={f.title}
                severity={f.severity}
                variant="unchanged"
              />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
