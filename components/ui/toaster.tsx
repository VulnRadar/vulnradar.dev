"use client";

import * as React from "react";
import { useTranslations } from "next-intl";

import { useToast } from "@/components/ui/use-toast";
import { usePublishToastPresence } from "@/components/ui/toast-presence";
import {
  Toast,
  ToastAction,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast";

/** Toasts on screen at once. The rest fold into a "+N more" line. */
export const MAX_VISIBLE_TOASTS = 3;

/**
 * Renders the toasts queued through useToast() (components/ui/use-toast.ts).
 * Mounted once in app/layout.tsx -- without it the toast state updated but
 * nothing ever drew it, so every toast() call (e.g. the billing-verification
 * modal's error/success feedback) was silent.
 *
 * The store is newest first. The newest MAX_VISIBLE_TOASTS open toasts are
 * drawn, oldest at the top so the newest sits closest to the corner; older
 * ones wait behind the "+N more" line and are drawn (with a fresh timer) once
 * a slot frees up, or all at once when the line is expanded. A toast that has
 * just been closed is kept drawn until the store drops it so it can play its
 * exit, and does not count against the cap.
 */
export function Toaster() {
  const t = useTranslations("common");
  const { toasts } = useToast();
  const [expanded, setExpanded] = React.useState(false);

  const open = toasts.filter((t) => t.open !== false);
  const hidden = Math.max(0, open.length - MAX_VISIBLE_TOASTS);

  React.useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- folds the stack back once it fits again, so a later pile-up starts collapsed
    if (hidden === 0) setExpanded(false);
  }, [hidden]);

  const drawn = new Set(
    (expanded ? open : open.slice(0, MAX_VISIBLE_TOASTS)).map((t) => t.id),
  );
  const shown = toasts.filter((t) => t.open === false || drawn.has(t.id));

  usePublishToastPresence(shown.length > 0);

  return (
    <ToastProvider>
      {[...shown]
        .reverse()
        .map(({ id, title, description, action, ...props }) => (
          <Toast key={id} {...props}>
            <div className="min-w-0">
              {title && <ToastTitle>{title}</ToastTitle>}
              {description && (
                <ToastDescription>{description}</ToastDescription>
              )}
              {action && (
                <div className="mt-2.5 flex gap-2">
                  {React.isValidElement(action) ? (
                    action
                  ) : (
                    <ToastAction
                      altText={action.altText ?? action.label}
                      onClick={action.onClick}
                    >
                      {action.label}
                    </ToastAction>
                  )}
                </div>
              )}
            </div>
            <ToastClose />
          </Toast>
        ))}
      <ToastViewport>
        {hidden > 0 && (
          <li className="pointer-events-auto order-first list-none self-end">
            <button
              type="button"
              aria-expanded={expanded}
              onClick={() => setExpanded((v) => !v)}
              className="min-h-11 rounded-md border border-border bg-card px-3 text-xs font-medium text-muted-foreground shadow-sm transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring sm:min-h-7"
            >
              {expanded
                ? t("toastShowFewer")
                : t("toastMore", { count: hidden })}
            </button>
          </li>
        )}
      </ToastViewport>
    </ToastProvider>
  );
}
