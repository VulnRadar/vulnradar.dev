"use client";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { LucideIcon } from "lucide-react";
import { BottomSheet } from "@/components/shared/bottom-sheet";
import {
  PHONE_QUERY,
  useMediaQuery,
} from "@/components/shared/use-media-query";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";

/**
 * The overflow menu, once (ledger 6k9): a dropdown from 640px up and a bottom
 * sheet below it.
 *
 * The rule for every overflow menu in the product is a gap under the trigger,
 * never off the screen, and a bottom sheet on a phone. The team actions menu
 * broke all three: on desktop it opened 40px down a 44px button and overlapped
 * it, and on a phone it ran off the left edge.
 *
 * - From 640px: the DropdownMenu, opening 8px below the trigger, right-aligned
 *   to it, with 8px of collision padding so it flips or shifts instead of
 *   leaving the screen.
 * - Below 640px: the same items in a `BottomSheet` (a plain list of buttons and
 *   links, since the arrow-key contract of role="menu" is not built), 48px rows
 *   and a Cancel row at the bottom. Every row carries `data-primary-action`, the attribute
 *   ui-refresh-qa-gate measures at 44px on phones.
 *
 * `trigger` is the button (it gets the menu's ARIA attributes through Radix's
 * `asChild`), `label` names the menu for screen readers and is the sheet's
 * title. An item takes an `onSelect` or an `href`. A `danger` item is only
 * styled: a destructive action still confirms through `useConfirm` at the call
 * site, so `onSelect` should open the confirmation, not do the damage. On a
 * phone the sheet closes before `onSelect` runs, so a dialog it opens is not
 * stacked on a closing sheet.
 *
 * `hidden` items are dropped, and a separator left at an edge or doubled up
 * is skipped, so a caller can filter by permission without tracking dividers.
 */
export interface ActionMenuItem {
  key: string;
  label: string;
  icon?: LucideIcon;
  onSelect?: () => void;
  href?: string;
  danger?: boolean;
  disabled?: boolean;
  hidden?: boolean;
}

export type ActionMenuEntry = ActionMenuItem | { separator: true };

export interface ActionMenuProps {
  trigger: ReactNode;
  items: ActionMenuEntry[];
  /** Names the menu, and titles the phone sheet. */
  label: string;
  cancelLabel?: string;
  onOpenChange?: (open: boolean) => void;
  className?: string;
}

/** Items that survive `hidden`, with stray separators removed. */
export function visibleEntries(items: ActionMenuEntry[]): ActionMenuEntry[] {
  const shown = items.filter((e) => "separator" in e || !e.hidden);
  return shown.filter((e, i) => {
    if (!("separator" in e)) return true;
    const prev = shown[i - 1];
    return i > 0 && i < shown.length - 1 && !(prev && "separator" in prev);
  });
}

const DANGER_DROPDOWN =
  "text-destructive focus:bg-destructive/10 focus:text-destructive";

export function ActionMenu({
  trigger,
  items,
  label,
  cancelLabel,
  onOpenChange,
  className,
}: ActionMenuProps) {
  const t = useTranslations("common");
  const phone = useMediaQuery(PHONE_QUERY);
  const [open, setOpen] = useState(false);
  const entries = visibleEntries(items);
  if (entries.every((e) => "separator" in e)) return null;

  function setSheetOpen(next: boolean) {
    setOpen(next);
    onOpenChange?.(next);
  }

  if (phone) {
    return (
      <BottomSheet
        open={open}
        onOpenChange={setSheetOpen}
        title={label}
        trigger={trigger}
        className={className}
      >
        <div className="flex flex-col">
          {entries.map((entry, i) => {
            if ("separator" in entry) {
              return (
                <div
                  key={`separator-${i}`}
                  aria-hidden
                  className="my-1 h-px bg-border/50"
                />
              );
            }
            const row = cn(
              "flex min-h-12 w-full items-center gap-3 rounded-md px-2.5 text-left text-[15px] transition-colors hover:bg-muted disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-5 [&_svg]:shrink-0",
              focus.ring,
              entry.danger ? "text-destructive" : "text-foreground",
            );
            const content = (
              <>
                {entry.icon && (
                  <entry.icon
                    aria-hidden
                    className={
                      entry.danger ? undefined : "text-muted-foreground"
                    }
                  />
                )}
                {entry.label}
              </>
            );
            if (entry.href && !entry.disabled) {
              return (
                <Link
                  key={entry.key}
                  href={entry.href}
                  data-primary-action
                  className={row}
                  onClick={() => setSheetOpen(false)}
                >
                  {content}
                </Link>
              );
            }
            return (
              <button
                key={entry.key}
                type="button"
                data-primary-action
                disabled={entry.disabled}
                className={row}
                onClick={() => {
                  setSheetOpen(false);
                  entry.onSelect?.();
                }}
              >
                {content}
              </button>
            );
          })}
          <button
            type="button"
            data-primary-action
            onClick={() => setSheetOpen(false)}
            className={cn(
              "mt-1 flex min-h-12 w-full items-center justify-center rounded-md border-t border-border/50 text-[15px] font-semibold text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
              focus.ring,
            )}
          >
            {cancelLabel ?? t("cancel")}
          </button>
        </div>
      </BottomSheet>
    );
  }

  return (
    <DropdownMenu onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>{trigger}</DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        collisionPadding={8}
        aria-label={label}
        className={cn("w-56", className)}
      >
        {entries.map((entry, i) => {
          if ("separator" in entry) {
            return <DropdownMenuSeparator key={`separator-${i}`} />;
          }
          const body = (
            <>
              {entry.icon && <entry.icon aria-hidden />}
              {entry.label}
            </>
          );
          return (
            <DropdownMenuItem
              key={entry.key}
              disabled={entry.disabled}
              asChild={!!entry.href}
              onSelect={entry.href ? undefined : () => entry.onSelect?.()}
              className={cn(entry.danger && DANGER_DROPDOWN)}
            >
              {entry.href ? <Link href={entry.href}>{body}</Link> : body}
            </DropdownMenuItem>
          );
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
