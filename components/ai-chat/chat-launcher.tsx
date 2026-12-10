import type { CSSProperties } from "react";
import { Sparkles, X } from "lucide-react";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { CHAT_LAUNCHER } from "@/lib/ui/overlay-offsets";

/**
 * The look of the floating chat launcher, shared by the real one in
 * chat-widget.tsx and the static one ChatWidgetMount shows an anonymous
 * visitor before the widget has loaded. Two copies of these classes is how the
 * two launchers drifted apart once already, and the swap from one to the other
 * must not move or resize anything.
 *
 * Desktop only. Below sm the chat is a full-screen sheet and nothing floats
 * over the page: it is opened from the More sheet in the app and from the
 * phone menu on public pages (components/ai-chat/open-chat.ts), so there is no
 * button sitting on top of content on a phone.
 *
 * 44px, in the brand tint rather than a filled circle, with a tooltip. The
 * text-primary colour is routed to --primary-text in app/globals.css, so the
 * icon holds its contrast in the light theme too.
 */
export const LAUNCHER_CLASS = cn(
  "vr-chat-launcher group fixed right-5 z-50 hidden sm:flex",
  "h-11 w-11 items-center justify-center rounded-full",
  "border border-primary/35 bg-primary/15 text-primary shadow-lg",
  "hover:bg-primary/25 transition-colors touch-manipulation",
  focus.ring,
);

/** What the launcher is called in the tooltip, and what a pointer user is told. */
export const LAUNCHER_TOOLTIP = "Ask AI";

// right-5 and h-11 w-11 above are this same inset and size as Tailwind literals.
const BASE_BOTTOM = `${CHAT_LAUNCHER.inset}px`;

/**
 * Where the launcher sits. `--vr-cookie-h` is the cookie notice's measured
 * height, `barLift` clears a page's own bottom action bar (measured in
 * chat-widget.tsx), and `footerLift` is how far up a footer has pushed it
 * (footer-stop.ts). A footer and an action bar are never the same thing, so
 * the larger of the two wins rather than their sum.
 */
export function launcherStyle(barLift = 0, footerLift = 0): CSSProperties {
  const resting = `calc(${BASE_BOTTOM} + var(--vr-cookie-h, 0px) + ${barLift}px)`;
  return {
    bottom: footerLift > 0 ? `max(${resting}, ${footerLift}px)` : resting,
  };
}

/** The icon and the tooltip: the children of every launcher button. */
export function LauncherFace({
  open = false,
  label = LAUNCHER_TOOLTIP,
}: {
  open?: boolean;
  label?: string;
}) {
  return (
    <>
      {open ? (
        <X className="h-5 w-5" aria-hidden="true" />
      ) : (
        <Sparkles className="h-5 w-5" aria-hidden="true" />
      )}
      {/* aria-hidden: the button's own aria-label is its name, and a second
          copy of it in the tree would be read twice. */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute right-full top-1/2 mr-2 -translate-y-1/2 whitespace-nowrap rounded-md border border-border bg-popover px-2 py-1 text-xs font-medium text-popover-foreground opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
      >
        {label}
      </span>
    </>
  );
}
