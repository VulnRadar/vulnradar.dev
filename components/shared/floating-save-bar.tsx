"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  interpretEditSave,
  interpretEditThrow,
  type EditSaveOutcome,
} from "@/components/shared/edit-dialog-outcome";
import { readableSaveMessage } from "@/components/shared/save-confirmation-outcome";
import { cn } from "@/lib/ui/utils";

/**
 * The one save bar: it floats over the page and follows the scroll, and it
 * exists only while a form has unsaved changes (ledger 6k12).
 *
 * It replaces the three different bars the product grew (profile, admin
 * settings, the settings form), one of which sat at the end of the page where
 * nobody scrolling the form could see it. Mount it once at the end of the
 * page content, give it the number of changed fields, and it draws:
 *
 * - an amber dot (the warning token) and "N unsaved change(s)", through the
 *   plural rule so one change is not "1 changes". Never a checkmark: an
 *   unsaved state is not a success state.
 * - Discard and Save changes. `onSave` may be async and may return what an
 *   EditDialog's `onSave` returns: nothing means it worked, a message or
 *   `{ ok: false, error }` (or a throw) keeps the bar up with the message
 *   under it, and the busy state disables both buttons while it runs. The
 *   caller clears its dirty state to make the bar go away, so a failed save
 *   can never look like a finished one.
 * - a spacer in the flow, the height of the bar, so it never hides the last
 *   row of the form.
 *
 * Desktop: a centred card, at most 560px wide. Phone: above the tab bar
 * (--vr-tab-bar-h, published by the app shell) and the safe area, with the
 * message on its own row and full-width 44px buttons. Both offsets also clear
 * the cookie notice (--vr-cookie-h). `data-primary-action` on both buttons is
 * the attribute ui-refresh-qa-gate measures at 44px on phones.
 *
 * It is a region with a name, and the message is announced politely when the
 * bar appears: the live region is mounted all the time (a region inserted
 * together with its text is often not announced) and only its text changes.
 *
 * The English strings are props with defaults until the shared message keys
 * land (common: unsavedChanges, discard, saveChanges); a locale can pass its
 * own.
 */
export interface FloatingSaveBarProps {
  /** How many fields differ from what is saved. Zero hides the bar. */
  count: number;
  onDiscard: () => void;
  onSave: () => EditSaveOutcome | Promise<EditSaveOutcome>;
  /** The region's name, read by screen readers. */
  label?: string;
  /** Overrides the "N unsaved change(s)" text, for a translated plural. */
  message?: string;
  discardLabel?: string;
  saveLabel?: string;
  savingLabel?: string;
  /** Turn off the in-flow spacer when the page already pads its bottom. */
  spacer?: boolean;
  className?: string;
}

export function FloatingSaveBar({
  count,
  onDiscard,
  onSave,
  label,
  message,
  discardLabel,
  saveLabel,
  savingLabel,
  spacer = true,
  className,
}: FloatingSaveBarProps) {
  const t = useTranslations("common");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = count > 0;
  const text = message ?? t("unsavedCount", { count });

  async function save() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = interpretEditSave(await onSave());
      if (result.kind === "failed") {
        setError(readableSaveMessage(result.message, t("saveFailed")));
      }
    } catch (err) {
      const result = interpretEditThrow(err);
      if (result.kind === "failed") {
        setError(readableSaveMessage(result.message, t("saveFailed")));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {shown ? text : ""}
      </div>
      {shown && (
        <>
          {spacer && <div aria-hidden className="h-[170px] sm:h-24" />}
          <section
            aria-label={label ?? t("unsavedChanges")}
            className={cn(
              "fixed left-1/2 z-30 flex w-[min(560px,calc(100vw-32px))] -translate-x-1/2 flex-wrap items-center justify-between gap-x-3 gap-y-2.5 rounded-lg border border-border bg-card p-3 shadow-xl sm:flex-nowrap sm:py-2.5 sm:pl-4 sm:pr-2.5",
              "bottom-[calc(var(--vr-tab-bar-h,0px)+var(--vr-cookie-h,0px)+env(safe-area-inset-bottom)+8px)] sm:bottom-[calc(20px+var(--vr-cookie-h,0px))]",
              className,
            )}
          >
            <p className="m-0 flex w-full min-w-0 items-center gap-2.5 text-sm font-semibold text-foreground sm:w-auto">
              <span
                aria-hidden
                className="size-2 shrink-0 rounded-full bg-[hsl(var(--warning))]"
              />
              {text}
            </p>
            <div className="flex w-full gap-2 sm:w-auto sm:shrink-0">
              <Button
                type="button"
                variant="outline"
                data-primary-action
                disabled={busy}
                onClick={onDiscard}
                className="h-11 flex-1 sm:h-9 sm:flex-none"
              >
                {discardLabel ?? t("discard")}
              </Button>
              <Button
                type="button"
                data-primary-action
                disabled={busy}
                onClick={save}
                className="h-11 flex-1 sm:h-9 sm:flex-none"
              >
                {busy && <Loader2 className="animate-spin" aria-hidden />}
                {busy
                  ? (savingLabel ?? t("savingShort"))
                  : (saveLabel ?? t("saveChanges"))}
              </Button>
            </div>
            {error && (
              <p
                role="alert"
                className="m-0 w-full text-sm leading-snug text-destructive"
              >
                {error}
              </p>
            )}
          </section>
        </>
      )}
    </>
  );
}
