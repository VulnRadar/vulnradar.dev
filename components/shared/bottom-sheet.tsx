"use client";

import type { ReactNode } from "react";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/ui/utils";

/**
 * The phone sheet: `components/ui/sheet.tsx` with `side="bottom"`, set up the
 * way every in-page menu, picker and filter list on a phone is meant to look
 * (ledger 6k9 and 6k34: in-page menus on phones are bottom sheets, never a
 * half-width panel pinned to one side).
 *
 * Full width, a grab handle, at most 85vh with its own scroll, the safe area
 * below the last row, and rounded only on top. Radix supplies what a sheet
 * needs to be a dialog: focus is trapped inside, Escape and the backdrop close
 * it, and focus returns to the trigger (or, for a sheet opened from state, to
 * whatever had focus, through `useDialogFocusRestore` in the Sheet).
 *
 * A sheet always has a visible `title`. The primitive's close chip sits at the
 * top right, and a title row is what keeps it from landing on the first item.
 *
 * Pass `trigger` for a sheet that owns its button, or control it with `open`
 * and `onOpenChange` when the trigger lives elsewhere (ActionMenu,
 * SectionPicker). `data-primary-action` belongs on a full-width action inside
 * a sheet (a Save, a Cancel row): ui-refresh-qa-gate measures those at 44px.
 */
export interface BottomSheetProps {
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
  title: string;
  description?: string;
  /** A control that opens the sheet. Rendered through Radix's `asChild`. */
  trigger?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function BottomSheet({
  open,
  onOpenChange,
  title,
  description,
  trigger,
  children,
  className,
}: BottomSheetProps) {
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      {trigger && <SheetTrigger asChild>{trigger}</SheetTrigger>}
      <SheetContent
        side="bottom"
        variant="compact"
        // Without a description Radix warns about a missing aria-describedby;
        // undefined is the documented way to say there is none on purpose.
        {...(description ? {} : { "aria-describedby": undefined })}
        className={cn(
          "max-h-[85vh] gap-0 overscroll-contain rounded-t-xl p-2 pb-[calc(12px+env(safe-area-inset-bottom))]",
          className,
        )}
      >
        <div
          aria-hidden
          className="mx-auto mb-1 mt-0.5 h-1 w-9 rounded-full bg-muted"
        />
        <div className="flex min-h-10 flex-col justify-center px-2.5 pr-12">
          <SheetTitle className="text-xs font-semibold leading-tight text-muted-foreground">
            {title}
          </SheetTitle>
          {description && (
            <SheetDescription className="text-xs leading-snug">
              {description}
            </SheetDescription>
          )}
        </div>
        {children}
      </SheetContent>
    </Sheet>
  );
}
