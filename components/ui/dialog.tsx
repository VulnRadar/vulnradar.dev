"use client";

import * as React from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/ui/utils";
import {
  modalBand,
  modalCloseChip,
  modalCloseClearance,
  modalCompact,
  modalMotion,
  modalPanel,
  modalPhoneSheet,
  modalPositioner,
  modalScrim,
  modalSize,
  modalTier,
  type ModalSize,
  type ModalTier,
} from "@/components/ui/modal-grammar";
import {
  composeAutoFocus,
  DialogFocusOrigin,
  useDialogFocusRestore,
} from "@/components/ui/dialog-focus";
import { GrabHandle } from "@/components/ui/grab-handle";

const Dialog = DialogPrimitive.Root;

const DialogTrigger = DialogPrimitive.Trigger;

const DialogPortal = DialogPrimitive.Portal;

const DialogClose = DialogPrimitive.Close;

/**
 * Which tier the surrounding DialogContent is.
 *
 * Header, body and footer read this instead of taking a prop, so a call site
 * cannot pair a banded header with a padded panel (which is exactly how the
 * shells drifted apart the first time: every modal restated its own padding).
 * Picking `variant` on DialogContent is the only styling decision left.
 */
const DialogTierContext = React.createContext<ModalTier>("compact");

const DialogOverlay = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Overlay>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Overlay>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Overlay
    ref={ref}
    className={cn(modalScrim, modalMotion.scrim, className)}
    {...props}
  />
));
DialogOverlay.displayName = DialogPrimitive.Overlay.displayName;

interface DialogContentProps extends React.ComponentPropsWithoutRef<
  typeof DialogPrimitive.Content
> {
  /**
   * `shell` is the house modal: header band, scrolling body, footer band. Use
   * it for anything with a form, a list or content that can grow.
   *
   * `compact` is a single padded box that scrolls as one, for prompts short
   * enough that three dividers would be theater. It stays the default so the
   * dozens of two-sentence dialogs do not each have to opt out.
   */
  variant?: ModalTier;
  /** Width rung. Overridden by an explicit max-w in `className`. */
  size?: ModalSize;
  /** Below 640px the dialog is a bottom sheet, matching BottomSheet. */
  phoneSheet?: boolean;
}

const DialogContent = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Content>,
  DialogContentProps
>(
  (
    {
      className,
      children,
      variant = "compact",
      size = "md",
      phoneSheet = false,
      onOpenAutoFocus,
      onCloseAutoFocus,
      ...props
    },
    ref,
  ) => {
    // Radix returns focus only to a rendered <DialogTrigger>, and most dialogs
    // here open from state. See components/ui/dialog-focus.ts.
    const focus = useDialogFocusRestore(onCloseAutoFocus);
    const t = useTranslations("common");
    const closeRef = React.useRef<HTMLButtonElement>(null);
    return (
      <DialogPortal>
        <DialogFocusOrigin originRef={focus.originRef} />
        <DialogOverlay />
        <div className={modalPositioner}>
          <DialogPrimitive.Content
            ref={ref}
            className={cn(
              modalPanel,
              modalMotion.panel,
              modalTier[variant],
              modalSize[size],
              phoneSheet && modalPhoneSheet,
              className,
            )}
            onOpenAutoFocus={composeAutoFocus(onOpenAutoFocus, (e) => {
              // Radix's default focuses the first focusable descendant, which in
              // this product is often a submit or destructive button, so Enter
              // could fire it the instant the dialog opened. That is still the
              // reason for preventDefault().
              //
              // What preventDefault() ALONE did was leave focus on the trigger,
              // which Radix has just put behind an aria-hidden barrier: a
              // keyboard user got no visible focus anywhere on screen, a screen
              // reader was never told a dialog had opened, and the first Tab was
              // eaten by FocusScope hauling focus back inside. Moving focus to
              // the panel itself keeps Enter inert (the panel is not a control)
              // while satisfying SC 2.4.3 and 4.1.2: focus is inside the dialog,
              // the dialog is announced, and Tab continues from here. Radix gives
              // Content tabindex="-1" for exactly this, and the global
              // :focus-visible rule in app/globals.css skips tabindex="-1", so
              // this does not paint a ring around the whole panel.
              e.preventDefault();
              // preventScroll: focusing an element scrolls it into view, and on
              // a panel taller than a phone's viewport the browser satisfied
              // that by scrolling to the bottom of the dialog. The focus itself
              // is what this block is for; the scroll was never wanted.
              (e.currentTarget as HTMLElement).focus({ preventScroll: true });
            })}
            onCloseAutoFocus={focus.onCloseAutoFocus}
            {...props}
          >
            {phoneSheet && (
              <GrabHandle
                onClose={() => closeRef.current?.click()}
                className="pointer-coarse:hidden max-sm:pointer-coarse:block"
              />
            )}
            <DialogTierContext.Provider value={variant}>
              {children}
            </DialogTierContext.Provider>
            <DialogPrimitive.Close ref={closeRef} className={modalCloseChip}>
              <X className="h-4 w-4" />
              <span className="sr-only">{t("close")}</span>
            </DialogPrimitive.Close>
          </DialogPrimitive.Content>
        </div>
      </DialogPortal>
    );
  },
);
DialogContent.displayName = DialogPrimitive.Content.displayName;

const DialogHeader = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const tier = React.useContext(DialogTierContext);
  return (
    <div
      className={cn(
        tier === "shell" ? modalBand.header : modalCompact.header,
        // Every Dialog renders a close chip, so every Dialog header reserves
        // its corner. Without it a long title ran underneath the button.
        modalCloseClearance[tier],
        className,
      )}
      {...props}
    />
  );
};
DialogHeader.displayName = "DialogHeader";

/**
 * The scrolling middle band. Only meaningful inside `variant="shell"`; in a
 * compact dialog the whole panel already scrolls, so it renders as a plain
 * block and adds nothing.
 */
const DialogBody = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const tier = React.useContext(DialogTierContext);
  const ref = React.useRef<HTMLDivElement>(null);
  // Radix keeps the panel mounted between openings, so a body left scrolled by
  // one row was still scrolled when the next row opened it. Layout effect, so
  // the reset happens before paint rather than as a visible jump.
  React.useLayoutEffect(() => {
    if (ref.current) ref.current.scrollTop = 0;
  }, []);
  return (
    <div
      ref={ref}
      className={cn(tier === "shell" ? modalBand.body : undefined, className)}
      {...props}
    />
  );
};
DialogBody.displayName = "DialogBody";

/**
 * On a phone a footer's actions stack full width, 44px tall, primary on top
 * (the footer is flex-col-reverse and the primary action comes last in the
 * markup), so neither can end up half off-screen or under a thumb-sized gap.
 * From sm up the footer is the usual right-aligned row. Applied here and in
 * AlertDialogFooter, so EditDialog, useConfirm and every dialog get it.
 */
export const modalFooterPhone =
  "max-sm:[&>a]:min-h-11 max-sm:[&>a]:w-full max-sm:[&>button]:min-h-11 max-sm:[&>button]:w-full";

const DialogFooter = ({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>) => {
  const tier = React.useContext(DialogTierContext);
  return (
    <div
      className={cn(
        tier === "shell" ? modalBand.footer : modalCompact.footer,
        modalFooterPhone,
        className,
      )}
      {...props}
    />
  );
};
DialogFooter.displayName = "DialogFooter";

const DialogTitle = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Title>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Title>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Title
    ref={ref}
    className={cn(
      "text-base font-semibold leading-tight tracking-tight text-foreground",
      className,
    )}
    {...props}
  />
));
DialogTitle.displayName = DialogPrimitive.Title.displayName;

const DialogDescription = React.forwardRef<
  React.ElementRef<typeof DialogPrimitive.Description>,
  React.ComponentPropsWithoutRef<typeof DialogPrimitive.Description>
>(({ className, ...props }, ref) => (
  <DialogPrimitive.Description
    ref={ref}
    className={cn("text-sm leading-relaxed text-muted-foreground", className)}
    {...props}
  />
));
DialogDescription.displayName = DialogPrimitive.Description.displayName;

export {
  Dialog,
  DialogPortal,
  DialogOverlay,
  DialogClose,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogBody,
  DialogFooter,
  DialogTitle,
  DialogDescription,
};
