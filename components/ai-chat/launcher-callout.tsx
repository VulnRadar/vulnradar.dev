"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { X } from "lucide-react";
import { useTranslations } from "next-intl";
import { APP_NAME, AI_BOT_NAME } from "@/lib/config/client-constants";
import { CHAT_LAUNCHER } from "@/lib/ui/overlay-offsets";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { LAUNCHER_TOAST_HIDE } from "@/components/ai-chat/chat-launcher";

export const CALLOUT_STORAGE_KEY = "vr-chat-callout-seen";
export const CALLOUT_DELAY_MS = 4000;

function seen(): boolean {
  try {
    return localStorage.getItem(CALLOUT_STORAGE_KEY) === "1";
  } catch {
    // Storage blocked: stay quiet rather than greet on every page.
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(CALLOUT_STORAGE_KEY, "1");
  } catch {
    // Nothing to remember it with; seen() already reports true here.
  }
}

/**
 * The "Questions about VulnRadar? Ask Vera." bubble to the left of the
 * launcher. It appears once per browser a few seconds after load (never on
 * first paint), and is gone for good once it has been shown and then closed,
 * or the chat has been opened. `style` is the launcher's own, so it rides
 * above the cookie notice, an action bar and a footer exactly as it does.
 * Desktop only, like the launcher.
 */
export function LauncherCallout({
  open,
  onOpen,
  style,
}: {
  open: boolean;
  onOpen: () => void;
  style: CSSProperties;
}) {
  const t = useTranslations("aiChat");
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (open) {
      markSeen();
      // oxlint-disable-next-line react/set-state-in-effect -- the chat opening takes the greeting away for good
      setVisible(false);
      return;
    }
    if (seen()) return;
    const id = window.setTimeout(() => {
      markSeen();
      setVisible(true);
    }, CALLOUT_DELAY_MS);
    return () => window.clearTimeout(id);
  }, [open]);

  if (!visible || open) return null;

  return (
    <div
      role="group"
      aria-label={t("calloutLabel")}
      style={{
        ...style,
        bottom: "var(--vr-launcher-bottom)",
        right: CHAT_LAUNCHER.inset + CHAT_LAUNCHER.size + 12,
        height: CHAT_LAUNCHER.size,
      }}
      className={cn(
        "fixed z-50 hidden items-center sm:flex",
        LAUNCHER_TOAST_HIDE,
      )}
    >
      <div className="flex items-center gap-1 rounded-lg border border-border bg-popover py-1 pl-1 pr-1 text-popover-foreground shadow-lg motion-safe:animate-in motion-safe:fade-in-0 motion-safe:duration-200">
        <button
          type="button"
          onClick={onOpen}
          className={`min-h-8 rounded-md px-2.5 text-left text-sm transition-colors hover:bg-accent ${focus.ring}`}
        >
          {t("calloutText", { app: APP_NAME, name: AI_BOT_NAME })}
        </button>
        <button
          type="button"
          onClick={() => setVisible(false)}
          aria-label={t("calloutDismiss")}
          className={`flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground ${focus.ring}`}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
