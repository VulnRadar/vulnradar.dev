"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/ui/utils";
import { useModalA11y } from "@/lib/hooks/use-modal-a11y";
import {
  modalBand,
  modalCloseChip,
  modalMotion,
  modalPanel,
  modalPositioner,
  modalScrim,
  modalSize,
  modalTier,
  type ModalSize,
} from "@/components/ui/modal-grammar";

interface ModalShellProps {
  open: boolean;
  onClose: () => void;
  title: React.ReactNode;
  /** Rendered under the title and wired to aria-describedby. */
  description?: React.ReactNode;
  /** Optional mark to the left of the title (a status chip, an avatar). */
  icon?: React.ReactNode;
  size?: ModalSize;
  /** Footer band content. Omit for a read-only detail panel. */
  footer?: React.ReactNode;
  /** Body padding is owned by the band; pass a className only to change it. */
  bodyClassName?: string;
  /**
   * Extra data attributes for the panel element.
   *
   * Exists for the product tour, which cuts its spotlight around a real DOM
   * node and finds it by `data-tour`. For a modal that node is the panel, and
   * the panel is the one element a caller cannot reach: this component owns
   * it. Narrowed to `data-*` so it stays a labelling channel and cannot be
   * used to smuggle in a second className, onClick or ref that would fight
   * with the ones below.
   */
  panelProps?: Record<`data-${string}`, string>;
  children: React.ReactNode;
}

/**
 * Whether a click on the scrim means "close". Only when the press began on the
 * scrim as well as ending there: a drag that starts in the panel (selecting
 * text in a field, say) and is released over the scrim makes the browser fire
 * the click on their common ancestor, the scrim, and closing then threw away
 * whatever the person had typed.
 */
export function scrimShouldClose(
  pressedOn: EventTarget | null,
  clickedOn: EventTarget | null,
  scrim: EventTarget,
): boolean {
  return pressedOn === scrim && clickedOn === scrim;
}

/**
 * The three-band modal for surfaces that are not Radix dialogs.
 *
 * Seven `<div className="fixed inset-0">` overlays lived in the admin area,
 * each painting its own `bg-black/60` scrim (which inverts against the light
 * theme, see modal-grammar.ts), its own `rounded-xl` panel, and its own close
 * button drawn variously as an `X` icon, a bare `×` glyph, or nothing at all.
 * They are all this component now, so they are pixel-identical to a
 * DialogContent without being ported to Radix.
 *
 * Why not just port them to Radix: these are click-outside-to-close panels
 * rendered inline inside a data table, several of them stacked on top of an
 * already-open Radix dialog. Moving them into a portal changes their z-order
 * and their close semantics, which is a behaviour change disguised as a style
 * change. `useModalA11y` already gives them the focus trap, Escape handling,
 * background `inert` and focus restoration that Radix would, so the only thing
 * they were missing was the chrome, and that is what this supplies.
 */
export function ModalShell({
  open,
  onClose,
  title,
  description,
  icon,
  size = "md",
  footer,
  bodyClassName,
  panelProps,
  children,
}: ModalShellProps) {
  const t = useTranslations("common");
  const { dialogProps, titleProps, descriptionProps } = useModalA11y({
    open,
    onClose,
    hasDescription: description !== undefined,
  });

  const pressedOn = React.useRef<EventTarget | null>(null);

  // Not rendered on the server: a modal is only ever open after an interaction,
  // and the portal below needs a document to attach to.
  if (!open || typeof document === "undefined") return null;

  // Rendered through a portal so the scrim is a direct child of <body>. Inline,
  // it sat inside the page's own wrapper, and useInertBackground (which inerts
  // every body child that does not contain the panel) therefore skipped the
  // whole app: the page behind stayed focusable and readable by a screen
  // reader. pointer-events-auto because Radix sets pointer-events: none on
  // <body> while one of its modal dialogs is open.
  return createPortal(
    // Presentational: the scrim is a convenience for pointer users, and the one
    // action it offers (close) is also on the keyboard-reachable button below
    // and on Escape, which useModalA11y binds. That is why it has no key
    // handler of its own, and role="presentation" says so.
    <div
      role="presentation"
      className={cn(
        modalScrim,
        modalPositioner,
        "pointer-events-auto animate-in fade-in-0",
      )}
      onPointerDown={(e) => {
        pressedOn.current = e.target;
      }}
      onClick={(e) => {
        if (scrimShouldClose(pressedOn.current, e.target, e.currentTarget)) {
          onClose();
        }
        pressedOn.current = null;
      }}
    >
      {/* Entrance only. This shell is not Radix: `if (!open) return null`
          above unmounts it on the same tick, so there is no element left
          on screen for an exit animation to run on. Adding the closed-state
          classes here would compile dead CSS and imply a fade-out that
          never plays. */}
      {/* The panel's role="dialog" and its Escape handling arrive in
          dialogProps from useModalA11y, where the rule cannot see them. The
          click handler only keeps a click inside the dialog from closing it,
          or from reaching whatever the shell is rendered inside. */}
      {/* oxlint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions */}
      <div
        className={cn(
          modalPanel,
          modalMotion.panelEnter,
          modalTier.shell,
          modalSize[size],
        )}
        onClick={(e) => e.stopPropagation()}
        {...panelProps}
        {...dialogProps}
      >
        <div className={cn(modalBand.header, "pr-12")}>
          <div className="flex items-center gap-2.5">
            {icon}
            <h2
              className="min-w-0 text-base font-semibold leading-tight tracking-tight text-foreground"
              {...titleProps}
            >
              {title}
            </h2>
          </div>
          {description !== undefined && (
            <p
              className="text-sm leading-relaxed text-muted-foreground"
              {...descriptionProps}
            >
              {description}
            </p>
          )}
        </div>

        <div className={cn(modalBand.body, bodyClassName)}>{children}</div>

        {footer !== undefined && (
          <div className={modalBand.footer}>{footer}</div>
        )}

        <button
          type="button"
          onClick={onClose}
          className={modalCloseChip}
          aria-label={t("close")}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>,
    document.body,
  );
}
