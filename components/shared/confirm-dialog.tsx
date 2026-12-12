"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2, X } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { InlineAlert } from "@/components/shared/inline-alert";
import { cn } from "@/lib/ui/utils";

/**
 * Footer buttons are 36px with 13.5px text from sm up (every dialog, owner
 * ledger 6k45). Phones keep the footer's own full-width 44px.
 */
export const DIALOG_FOOTER_BUTTON = "sm:h-9 sm:px-3.5 sm:text-[13.5px]";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  description: React.ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  danger?: boolean;
  /**
   * Failure message from the last attempt, rendered above the footer. Half the
   * hand-rolled copies of this dialog had nowhere to put one, so a rejected
   * delete looked exactly like a slow one: the spinner simply stopped.
   * `true` is a failure with no reason of its own, worded in the reader's
   * language.
   */
  error?: string | true | null;
  /** Set while the caller owns the pending state; otherwise it manages its own. */
  busy?: boolean;
  /** Holds the confirm button closed until an extra guard is satisfied (a typed name). */
  confirmDisabled?: boolean;
  onConfirm: () => void | Promise<void>;
  onCancel: () => void;
  /** Extra content between the description and the footer (a typed-name input, a list). */
  children?: React.ReactNode;
}

/**
 * The one confirmation dialog.
 *
 * Eleven confirmation mechanisms shipped at once, eight of which were ad-hoc
 * rebuilds of this exact AlertDialog with their own header, footer and busy
 * state. Eight copies is eight places to change when the copy, the busy
 * behaviour or the focus handling changes, and it is why some of them could
 * report a failure and others structurally could not.
 *
 * Radix supplies the focus trap, escape dismissal and role="alertdialog", so
 * none of that is maintained here. `busy` is optional: pass it when the caller
 * already tracks the pending flag (most do, to disable a row), otherwise the
 * dialog tracks it around `onConfirm` itself.
 *
 * Two variants and no more: the confirm button is the brand blue, or solid red
 * with `danger`. After a failed attempt it reads "Try again" and the message
 * sits above the footer; the dialog never closes on a failure.
 */
export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  danger,
  error,
  busy,
  confirmDisabled,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  const t = useTranslations("common");
  const [internalBusy, setInternalBusy] = useState(false);
  const isBusy = busy ?? internalBusy;
  // A failure turns the button into Try again, unless the caller is holding
  // it shut until something else happens first (a new code, a typed name):
  // a disabled "Try again" would promise what it cannot do.
  const retryable = !!error && !isBusy && !confirmDisabled;

  async function handleConfirm(e: React.MouseEvent<HTMLButtonElement>) {
    // Radix closes the dialog on an action click by default. Prevented so the
    // spinner stays visible while the action runs and, more importantly, so a
    // failure has somewhere to be shown instead of the dialog vanishing.
    e.preventDefault();
    setInternalBusy(true);
    try {
      await onConfirm();
    } catch {
      // Reported by the caller through `error`.
    } finally {
      setInternalBusy(false);
    }
  }

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // Escape and the scrim wait for the action; Cancel below does not.
        if (!next && !isBusy) onCancel();
      }}
    >
      {/* No variant and no size: `compact` at `sm` is exactly what a
          confirmation wants, and that is the AlertDialog default. This is the
          deliberately smaller tier, so the footer sits in the scroll flow
          rather than pinned under a divider. */}
      <AlertDialogContent>
        <AlertDialogHeader>
          {/* No icon tile: the red button already says this one is
              destructive, and the title says what goes. */}
          <div className="flex items-start justify-between gap-3">
            <AlertDialogTitle className="min-w-0 text-balance">
              {title}
            </AlertDialogTitle>
            {!isBusy && (
              <button
                type="button"
                onClick={onCancel}
                aria-label={t("close")}
                className="-mr-2 -mt-1.5 flex size-9 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring max-sm:size-11"
              >
                <X aria-hidden="true" className="size-4" />
              </button>
            )}
          </div>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>

        {/* Left as two bare children rather than wrapped in an AlertDialogBody:
            the compact tier is a `grid gap-4`, so header, children, error and
            footer are each their own row with the gap between them. Wrapping
            these two would collapse them into one row and leave a typed-name
            input touching the failure message directly under it. */}
        {children}
        {error && (
          <InlineAlert tone="error">
            {error === true ? t("confirmFailed") : error}
          </InlineAlert>
        )}

        <AlertDialogFooter>
          {/* Cancel stays live while the action runs. Closing the dialog does
              not stop a request already sent, but it must not trap anyone in a
              dialog whose server never answers, so it calls onCancel itself
              (the Radix path above ignores a close while busy). */}
          <AlertDialogCancel
            onClick={() => {
              if (isBusy) onCancel();
            }}
            className={DIALOG_FOOTER_BUTTON}
          >
            {cancelLabel ?? t("cancel")}
          </AlertDialogCancel>
          <AlertDialogAction
            onClick={handleConfirm}
            disabled={isBusy || confirmDisabled}
            data-primary-action
            className={cn(
              "gap-2",
              DIALOG_FOOTER_BUTTON,
              danger &&
                "bg-destructive text-destructive-foreground hover:bg-destructive/90",
            )}
          >
            {isBusy && (
              <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />
            )}
            {retryable ? t("tryAgain") : confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
