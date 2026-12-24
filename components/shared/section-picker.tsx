"use client";

import { useState } from "react";
import Link from "next/link";
import { Check, ChevronDown, type LucideIcon } from "lucide-react";
import { BottomSheet } from "@/components/shared/bottom-sheet";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";

/**
 * One way to move between the sections of a page that has several (account
 * settings, the admin panel), instead of two rows of tabs on a phone (ledger
 * 6k13, `profile-nav.css` and `profile-nav.js` in the mockups).
 *
 * - Below 640px: one full-width 44px button showing where you are (the current
 *   section's icon, name and one-line description). It opens a `BottomSheet`
 *   listing every section in its group, each with its description, the
 *   current one marked.
 * - From 640px up: a sticky sub-nav for a left column, with a label above each
 *   group. The page owns the column (the mockup's is 188px beside the
 *   content); this renders only the nav.
 *
 * Both render the same `groups`, so nothing reachable on a desktop is missing
 * on a phone. An item is a link (`href`) or a button (`onSelect`, for a page
 * that keeps its section in state or in the query string). The current item
 * carries `aria-current`. `data-primary-action` on the phone button and on the
 * sheet rows is the attribute ui-refresh-qa-gate measures at 44px.
 *
 * Used by ui-refresh-admin and ui-refresh-profile.
 */
export interface SectionPickerItem {
  id: string;
  label: string;
  /** One line: what is in the section. Shown on the phone button and sheet. */
  description: string;
  icon: LucideIcon;
  href?: string;
  onSelect?: () => void;
}

export interface SectionPickerGroup {
  label: string;
  items: SectionPickerItem[];
}

export interface SectionPickerProps {
  groups: SectionPickerGroup[];
  /** The id of the current item. */
  current: string;
  /** Names the nav and titles the phone sheet: "Account settings". */
  title: string;
  className?: string;
}

export function SectionPicker({
  groups,
  current,
  title,
  className,
}: SectionPickerProps) {
  const [open, setOpen] = useState(false);
  const all = groups.flatMap((g) => g.items);
  const selected = all.find((i) => i.id === current) ?? all[0];
  if (!selected) return null;
  const SelectedIcon = selected.icon;

  function choose(item: SectionPickerItem) {
    setOpen(false);
    item.onSelect?.();
  }

  return (
    <div className={className}>
      <div className="sm:hidden">
        <BottomSheet
          open={open}
          onOpenChange={setOpen}
          title={title}
          trigger={
            <button
              type="button"
              data-primary-action
              className={cn(
                "flex min-h-11 w-full items-center gap-2.5 rounded-md border border-border bg-card px-3.5 text-left text-sm font-semibold text-foreground transition-colors hover:bg-muted/40",
                focus.ring,
              )}
            >
              <SelectedIcon
                aria-hidden
                className="size-4 shrink-0 text-primary"
              />
              <span className="flex min-w-0 flex-1 items-baseline gap-2">
                <span className="shrink-0">{selected.label}</span>
                <span
                  title={selected.description}
                  className="min-w-0 truncate text-xs font-normal text-muted-foreground"
                >
                  {selected.description}
                </span>
              </span>
              <ChevronDown
                aria-hidden
                className="size-4 shrink-0 text-muted-foreground"
              />
            </button>
          }
        >
          <div className="flex flex-col">
            {groups.map((group) => (
              <div key={group.label} className="flex flex-col">
                <p className="m-0 px-2.5 pb-1 pt-3 text-xs font-semibold text-muted-foreground">
                  {group.label}
                </p>
                {group.items.map((item) => (
                  <SheetRow
                    key={item.id}
                    item={item}
                    current={item.id === selected.id}
                    onChoose={() => choose(item)}
                  />
                ))}
              </div>
            ))}
          </div>
        </BottomSheet>
      </div>

      <nav
        aria-label={title}
        // Below the fixed header and whatever banners push it down, and
        // scrolling on its own when the window is shorter than the list. The
        // page stretches this component's column (sm:h-full), or there is
        // nothing for the nav to stick inside.
        className="sticky top-[calc(5rem+var(--vr-banner-h,0px)+var(--vr-imp-banner-h,0px))] hidden max-h-[calc(100dvh-11rem-var(--vr-banner-h,0px)-var(--vr-imp-banner-h,0px)-var(--vr-cookie-h,0px))] overflow-y-auto overscroll-contain text-sm transition-[top] duration-300 [scrollbar-width:thin] sm:block"
      >
        {groups.map((group, g) => (
          <div key={group.label}>
            <p
              className={cn(
                "m-0 px-2.5 pb-1 text-xs font-semibold text-muted-foreground",
                g === 0 ? "pt-0" : "pt-4",
              )}
            >
              {group.label}
            </p>
            <ul className="m-0 flex list-none flex-col gap-px p-0">
              {group.items.map((item) => (
                <li key={item.id}>
                  <NavItem item={item} current={item.id === selected.id} />
                </li>
              ))}
            </ul>
          </div>
        ))}
      </nav>
    </div>
  );
}

function SheetRow({
  item,
  current,
  onChoose,
}: {
  item: SectionPickerItem;
  current: boolean;
  onChoose: () => void;
}) {
  const Icon = item.icon;
  const cls = cn(
    "flex min-h-14 w-full items-center gap-3 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-muted/60",
    focus.ring,
    current && "bg-muted",
  );
  const body = (
    <>
      <Icon
        aria-hidden
        className={cn(
          "size-4 shrink-0",
          current ? "text-primary" : "text-muted-foreground",
        )}
      />
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold text-foreground">
          {item.label}
        </span>
        <span className="mt-px block text-[13px] leading-snug text-muted-foreground">
          {item.description}
        </span>
      </span>
      {current && (
        <Check aria-hidden className="size-4 shrink-0 text-primary" />
      )}
    </>
  );
  return item.href ? (
    <Link
      href={item.href}
      data-primary-action
      aria-current={current ? "page" : undefined}
      onClick={onChoose}
      className={cls}
    >
      {body}
    </Link>
  ) : (
    <button
      type="button"
      data-primary-action
      aria-current={current ? "true" : undefined}
      onClick={onChoose}
      className={cls}
    >
      {body}
    </button>
  );
}

function NavItem({
  item,
  current,
}: {
  item: SectionPickerItem;
  current: boolean;
}) {
  const Icon = item.icon;
  const cls = cn(
    "flex min-h-[34px] w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors",
    focus.ring,
    current
      ? "bg-muted text-foreground"
      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
  );
  const body = (
    <>
      <Icon aria-hidden className="size-4 shrink-0" />
      {item.label}
    </>
  );
  return item.href ? (
    <Link
      href={item.href}
      aria-current={current ? "page" : undefined}
      className={cls}
    >
      {body}
    </Link>
  ) : (
    <button
      type="button"
      aria-current={current ? "true" : undefined}
      onClick={() => item.onSelect?.()}
      className={cls}
    >
      {body}
    </button>
  );
}
