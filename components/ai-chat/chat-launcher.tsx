import type { CSSProperties } from "react";
import { MessageCircle, X } from "lucide-react";
import { useTranslations } from "next-intl";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import {
  CHAT_LAUNCHER,
  PHONE_LAUNCHER_GAP,
  TOAST_GAP,
} from "@/lib/ui/overlay-offsets";

/**
 * The look of the floating chat launcher, shared by the real one in
 * chat-widget.tsx and the static one ChatWidgetMount shows an anonymous
 * visitor before the widget has loaded. Two copies of these classes is how the
 * two launchers drifted apart once already, and the swap from one to the other
 * must not move or resize anything.
 *
 * On a phone the same button rides above the tab bar and its safe-area inset,
 * and opens the full-screen chat sheet; the More sheet and the public phone
 * menu still open it too (components/ai-chat/open-chat.ts). It is hidden while
 * that sheet is open, which has its own close control.
 *
 * 48px solid brand circle with a chat bubble, and a tooltip. It changes
 * colour on hover and never moves or scales. The greeting beside it is
 * launcher-callout.tsx.
 */
export const LAUNCHER_CLASS = cn(
  "vr-chat-launcher group fixed right-5 z-50 flex",
  "bottom-(--vr-launcher-bottom-phone) sm:bottom-(--vr-launcher-bottom)",
  "h-12 w-12 items-center justify-center rounded-full",
  "bg-primary text-primary-foreground shadow-lg",
  "hover:bg-primary/90 transition-colors touch-manipulation",
  focus.ring,
);

// right-5 and h-12 w-12 above are this same inset and size as Tailwind literals.
const BASE_BOTTOM = `${CHAT_LAUNCHER.inset}px`;
// A phone adds the tab bar (published by the shell, absent on public pages)
// and its safe-area inset under the same gap.
const PHONE_BASE_BOTTOM = `calc(var(--vr-tab-bar-h, 0px) + env(safe-area-inset-bottom, 0px) + ${PHONE_LAUNCHER_GAP}px)`;

/**
 * Where the launcher sits, as the `bottom` for desktop and for a phone.
 * `--vr-cookie-h` is the cookie notice's measured height (on desktop
 * `--vr-cookie-right-h`, 0 once the notice sits in the left corner), `barLift` clears a
 * page's own bottom action bar (measured in chat-widget.tsx), and `footerLift`
 * is how far up a footer has pushed it (footer-stop.ts). A footer and an
 * action bar are never the same thing, so the larger of the two wins rather
 * than their sum.
 *
 * A phone ignores the footer: there it is most of a screen tall, so the
 * launcher rode up with it and then dropped back to its corner. It stays put,
 * and the footers leave room for it under their last line (max-sm:pb-20).
 */
export function launcherBottoms(
  barLift = 0,
  footerLift = 0,
  panelOpen = false,
): { desktop: string; phone: string; clear: string } {
  const rest = (base: string, cookie: string) =>
    `calc(${base} + var(${cookie}, 0px) + ${barLift}px)`;
  const lift = (resting: string) =>
    footerLift > 0 ? `max(${resting}, ${footerLift}px)` : resting;
  return {
    desktop: lift(rest(BASE_BOTTOM, "--vr-cookie-right-h")),
    phone: rest(PHONE_BASE_BOTTOM, "--vr-cookie-h"),
    clear: panelOpen ? `${CHAT_LAUNCHER.size + TOAST_GAP}px` : "0px",
  };
}

/**
 * While a toast shows, the closed launcher and its callout fade and slide
 * out (the toast takes the corner), and come back when the last one closes.
 * `visibility` is in the transition so it stays visible until the fade ends
 * and the hidden button is not focusable. Reduced motion: it just goes.
 */
export const LAUNCHER_TOAST_HIDE = cn(
  "transition-[opacity,transform,visibility,background-color] duration-200 motion-reduce:transition-none",
  "[html[data-vr-toast]_&]:pointer-events-none [html[data-vr-toast]_&]:invisible [html[data-vr-toast]_&]:translate-y-2 [html[data-vr-toast]_&]:opacity-0",
);

/** The two bottoms as the custom properties LAUNCHER_CLASS reads. */
export function launcherStyle(barLift = 0, footerLift = 0): CSSProperties {
  const { desktop, phone } = launcherBottoms(barLift, footerLift);
  return {
    "--vr-launcher-bottom": desktop,
    "--vr-launcher-bottom-phone": phone,
  } as CSSProperties;
}

/** The icon and the tooltip: the children of every launcher button. */
export function LauncherFace({ open = false }: { open?: boolean }) {
  const t = useTranslations("aiChat");
  return (
    <>
      {open ? (
        <X className="h-5 w-5" aria-hidden="true" />
      ) : (
        <MessageCircle className="h-5 w-5" aria-hidden="true" />
      )}
      {/* aria-hidden: the button's own aria-label is its name, and a second
          copy of it in the tree would be read twice. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-full top-1/2 mr-2 -translate-y-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        {open ? t("launcherClose") : t("launcherAsk")}
      </span>
    </>
  );
}
