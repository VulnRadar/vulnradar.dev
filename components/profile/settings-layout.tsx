import type { ReactNode } from "react";
import { cn } from "@/lib/ui/utils";

/**
 * The three pieces every account settings section is built from, as mocked
 * (profile-*.html: `.sech`, `.panel`, `.setrow`): a heading with its one line
 * and an optional InfoHint for the long explanation, a panel, and rows
 * divided inside it. One copy here so the nine sections cannot drift apart in
 * spacing the way the eight tabs had.
 */
export function SettingsSection({
  title,
  description,
  hint,
  actions,
  skeletonName,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** An <InfoHint> beside the heading, for the long explanation that would
   *  otherwise sit under it (ledger 6k13). */
  hint?: ReactNode;
  /** Buttons beside the heading, right-aligned, wrapping under it on a phone. */
  actions?: ReactNode;
  /** Pairs this section with its skeleton for the layout-shift check. */
  skeletonName?: string;
  children?: ReactNode;
  className?: string;
}) {
  return (
    <section
      data-skeleton-section={skeletonName}
      className={cn("flex flex-col gap-3", className)}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 basis-60">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold tracking-tight text-foreground">
              {title}
            </h2>
            {hint}
          </div>
          {description && (
            <p className="mt-0.5 text-sm text-muted-foreground">
              {description}
            </p>
          )}
        </div>
        {actions && (
          <div className="flex flex-wrap items-center gap-2">{actions}</div>
        )}
      </div>
      {children}
    </section>
  );
}

/** A section's panel, its rows divided. `danger` is the delete-account edge. */
export function SettingsPanel({
  danger = false,
  children,
  className,
}: {
  danger?: boolean;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "rounded-xl border bg-card divide-y divide-border/70",
        danger ? "border-destructive/35" : "border-border",
        className,
      )}
    >
      {children}
    </div>
  );
}

/**
 * One row: what it is on the left, its control on the right. On a phone the
 * control wraps under the text instead of squeezing it.
 */
export function SettingRow({
  title,
  description,
  children,
  className,
}: {
  title: ReactNode;
  description?: ReactNode;
  /** The row's control: a button, a switch, a status. */
  children?: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3.5 sm:px-[18px]",
        className,
      )}
    >
      <div className="min-w-0 flex-1 basis-[60%]">
        <div className="text-sm font-semibold text-foreground">{title}</div>
        {description && (
          <div className="mt-0.5 text-[13px] leading-snug text-muted-foreground">
            {description}
          </div>
        )}
      </div>
      {children && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {children}
        </div>
      )}
    </div>
  );
}
