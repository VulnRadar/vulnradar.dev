"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { ComponentType } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/providers/auth-provider";
import { chatHiddenOn } from "@/components/ai-chat/chat-visibility";
import {
  LAUNCHER_CLASS,
  LAUNCHER_TOAST_HIDE,
  LauncherFace,
  launcherBottoms,
  launcherStyle,
} from "@/components/ai-chat/chat-launcher";
import { LauncherCallout } from "@/components/ai-chat/launcher-callout";
import { useFooterStop } from "@/components/ai-chat/footer-stop";
import { usePublishLauncherBottom } from "@/components/ai-chat/launcher-bottom";
import { cn } from "@/lib/ui/utils";
import { AI_BOT_NAME } from "@/lib/config/client-constants";
import { AI_CHAT_ASK_EVENT, type AiChatAskDetail } from "@/lib/ai/chat-bridge";

type WidgetProps = { defaultOpen?: boolean };

/**
 * Keeps the floating AI chat widget off the critical path of every page.
 *
 * ChatWidget used to be a static import in the root layout, which put it in
 * the /layout entry chunk and therefore on all 311 routes. It pulls
 * react-markdown and remark-gfm at module scope, measured at ~50 KB gzipped
 * across two chunks, roughly a fifth of the JS an anonymous visitor to
 * /landing downloads, and it fires /api/v3/ai/info on mount. Every crawler and
 * every visitor to the ~790 public marketing and SEO pages paid for a chat
 * client most of them never open.
 *
 * It is imported on demand instead, and only where it can render:
 *
 * - Not at all on /docs, /admin and /browser/ (components/ai-chat/chat-visibility.ts),
 *   where the widget used to download, fetch /ai/info and then render null.
 * - For a signed-in account, once the browser goes idle, so the download and
 *   that request never compete with first paint.
 * - For an anonymous visitor, only when they reach for it. The widget's only
 *   content for them is a sign-in prompt, so what they get until then is a
 *   static launcher of the same size and place that imports the widget on
 *   click. Hover and focus only warm the module cache: the launcher is
 *   replaced by the real one on click, so a press that began on the static
 *   button never ends on a different element and gets lost.
 *
 * The one thing that must not break is lib/ai/chat-bridge.ts: "Ask about this"
 * on a scan summary dispatches a window event the widget subscribes to in an
 * effect, and an unmounted widget drops it. So the event also forces the
 * import, whoever is asking, and the detail is re-dispatched on the next frame
 * once the widget has mounted and its own listener is live.
 */
export function ChatWidgetMount() {
  const pathname = usePathname();
  const { me, isLoading } = useAuth();
  const [Widget, setWidget] = useState<ComponentType<WidgetProps> | null>(null);
  const [openOnLoad, setOpenOnLoad] = useState(false);
  const pendingAsk = useRef<AiChatAskDetail | null>(null);

  const hidden = chatHiddenOn(pathname);
  const signedIn = !!me?.userId;
  // Until auth settles a signed-in account cannot be told from an anonymous
  // visitor, and guessing wrong either way costs the download this avoids.
  const anonymous = !isLoading && !signedIn;

  const load = useCallback((open = false) => {
    void import("@/components/ai-chat/chat-widget").then((mod) => {
      if (open) setOpenOnLoad(true);
      // Stored via an updater so React does not call the component as a
      // lazy state initialiser.
      setWidget(() => mod.ChatWidget);
    });
  }, []);

  const warm = useCallback(() => {
    void import("@/components/ai-chat/chat-widget");
  }, []);

  useEffect(() => {
    if (Widget || hidden) return;

    const onAsk = (event: Event) => {
      pendingAsk.current =
        (event as CustomEvent<AiChatAskDetail>).detail ?? null;
      load();
    };
    window.addEventListener(AI_CHAT_ASK_EVENT, onAsk);

    // requestIdleCallback is unsupported in Safari before 17, so fall back to
    // a plain timeout rather than never loading the widget there.
    const hasIdle = typeof window.requestIdleCallback === "function";
    let handle: number | undefined;
    if (signedIn && !isLoading) {
      handle = hasIdle
        ? window.requestIdleCallback(() => load(), { timeout: 3000 })
        : window.setTimeout(() => load(), 1500);
    }

    return () => {
      window.removeEventListener(AI_CHAT_ASK_EVENT, onAsk);
      if (handle === undefined) return;
      if (hasIdle) window.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [Widget, hidden, signedIn, isLoading, load]);

  useEffect(() => {
    const detail = pendingAsk.current;
    if (!Widget || !detail) return;
    pendingAsk.current = null;
    // One frame after the widget commits, so its own listener is registered.
    const frame = requestAnimationFrame(() => {
      window.dispatchEvent(
        new CustomEvent<AiChatAskDetail>(AI_CHAT_ASK_EVENT, { detail }),
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [Widget]);

  // Once loaded it stays mounted, so an open conversation survives a
  // client-side trip through /docs; the widget hides itself there.
  if (Widget) return <Widget defaultOpen={openOnLoad} />;
  if (hidden) return null;
  // A signed-in account's widget loads when the browser goes idle, but a toast
  // can be up before that: it needs the launcher's place now, or it is painted
  // at rest and then slides clear of the footer.
  if (!anonymous) return <RestingBottom />;

  return <StaticLauncher onOpen={() => load(true)} onWarm={warm} />;
}

/** Where the launcher will be, published while there is none yet. */
function RestingBottom() {
  usePublishLauncherBottom(launcherBottoms(0, useFooterStop()));
  return null;
}

/**
 * Its own component so the footer observer only runs while this launcher is
 * the one on screen: once the widget loads it brings its own.
 */
function StaticLauncher({
  onOpen,
  onWarm,
}: {
  onOpen: () => void;
  onWarm: () => void;
}) {
  const t = useTranslations("aiChat");
  const footerLift = useFooterStop();
  usePublishLauncherBottom(launcherBottoms(0, footerLift));
  return (
    <>
      <LauncherCallout
        open={false}
        onOpen={onOpen}
        style={launcherStyle(0, footerLift)}
      />
      <button
        type="button"
        onClick={onOpen}
        onPointerEnter={onWarm}
        onFocus={onWarm}
        // Same box, offset and footer stop as the real launcher in
        // chat-widget.tsx (both come from chat-launcher.tsx). It does not measure
        // and lift clear of a fixed bottom bar the way that one does (the save
        // bars belong to signed-in surfaces, which never get this button); the
        // site notice stack and offline banner can still sit under it until the
        // visitor opens the real one. Upgrade if that gets reported.
        style={launcherStyle(0, footerLift)}
        className={cn(LAUNCHER_CLASS, LAUNCHER_TOAST_HIDE)}
        aria-label={t("launcherOpen", { name: AI_BOT_NAME })}
      >
        <LauncherFace />
      </button>
    </>
  );
}
