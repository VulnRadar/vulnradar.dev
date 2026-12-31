"use client";

import {
  Fragment,
  useRef,
  useEffect,
  useState,
  useCallback,
  useMemo,
  FormEvent,
  KeyboardEvent,
} from "react";
import {
  X,
  Send,
  Loader2,
  Trash2,
  ChevronDown,
  Copy,
  Check,
  Lock,
  AlertCircle,
  ArrowUpRight,
  ThumbsUp,
  ThumbsDown,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { useAuth } from "@/components/providers/auth-provider";
import {
  API,
  AI_BOT_NAME,
  APP_NAME,
  AI_CHAT_HISTORY_DAYS,
  AI_CHAT_MAX_INPUT_LENGTH,
} from "@/lib/config/client-constants";
import { tourAnchor } from "@/lib/tour/anchors";
import { useTourChromeSuppressed } from "@/lib/tour/tour-chrome";
// The path form of the logo. constants' LOGO_URL is the absolute one, meant
// for emails and structured data.
import { CONFIG_LOGO_URL } from "@/lib/config/config-values";
import { visibleText } from "@/lib/ai/think-parser";
import {
  buildAiMessages,
  persistableMessages,
  type ChatMessage,
} from "@/components/ai-chat/chat-history";
// message-content.tsx is the one renderer the widget and the admin
// conversation viewer share, so a link rel or code-block change lands in both.
import { MarkdownContent } from "@/components/ai-chat/message-content";
import { createChatEventDecoder } from "@/lib/ai/chat/stream-protocol";
import { AI_CHAT_ASK_EVENT, type AiChatAskDetail } from "@/lib/ai/chat-bridge";
import { LeadingIcon } from "@/components/shared/leading-icon";
import { fetchAiInfo } from "@/components/shared/ai-info";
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
import { trapTabKey } from "@/components/ai-chat/focus-trap";
import { useInertBackground } from "@/lib/hooks/use-modal-a11y";
import { useCopyFeedback } from "@/components/shared/copy-feedback";

type ProviderInfo = {
  configured: boolean;
  model: string;
  provider: string;
  aiDisabled?: boolean;
};

const STORAGE_KEY = "vulnradar_ai_chat_v1";
const PANEL_SIZE_KEY = "vulnradar_chat_size_v1";
// Where the chat stops being a floating panel and becomes a full-screen sheet.
// 639px is the line the sm breakpoint (640px) draws.
const SHEET_QUERY = "(max-width: 639px)";
const MAX_AGE_MS = AI_CHAT_HISTORY_DAYS * 24 * 60 * 60 * 1000;
// Read from config rather than declared here, because the product tour names
// the assistant too and a second literal is how a rename gets half-applied.
const BOT_NAME = AI_BOT_NAME;

const PANEL_MIN_WIDTH = 300;
const PANEL_MAX_WIDTH = 680;
const PANEL_MIN_HEIGHT = 300;
const PANEL_MAX_HEIGHT = 900;
const PANEL_DEFAULT_WIDTH = 420;
const PANEL_DEFAULT_HEIGHT = 640;
/** Pixels an arrow key resizes the panel by, and with Shift held. */
const PANEL_RESIZE_STEP = 24;
const PANEL_RESIZE_STEP_FAST = 96;
// The panel is anchored `sm:right-5 sm:bottom-20`, so what actually bounds it
// is the launcher underneath plus a margin on the other three sides.
const PANEL_GUTTER_X = 40;
const PANEL_GUTTER_Y = 96;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/**
 * How much room the floating panel has right now.
 *
 * The stored size is a preference, not a promise: a 640px-tall panel remembered
 * from a desktop monitor used to render at 640px in a 500px-tall window and run
 * its composer off the bottom of the screen. The preference is kept as typed and
 * clamped to this at render time, so making the window big again restores it.
 */
function availablePanelSize(): { width: number; height: number } {
  if (typeof window === "undefined")
    return { width: PANEL_MAX_WIDTH, height: PANEL_MAX_HEIGHT };
  return {
    width: Math.max(PANEL_MIN_WIDTH, window.innerWidth - PANEL_GUTTER_X),
    height: Math.max(PANEL_MIN_HEIGHT, window.innerHeight - PANEL_GUTTER_Y),
  };
}

function loadPanelSize() {
  if (typeof window === "undefined")
    return { width: PANEL_DEFAULT_WIDTH, height: PANEL_DEFAULT_HEIGHT };
  const room = availablePanelSize();
  const fallback = {
    width: Math.min(PANEL_DEFAULT_WIDTH, room.width),
    height: Math.min(PANEL_DEFAULT_HEIGHT, room.height),
  };
  try {
    const raw = localStorage.getItem(PANEL_SIZE_KEY);
    if (!raw) return fallback;
    const p = JSON.parse(raw);
    return {
      width: clamp(
        Number(p.width) || fallback.width,
        PANEL_MIN_WIDTH,
        PANEL_MAX_WIDTH,
      ),
      height: clamp(
        Number(p.height) || fallback.height,
        PANEL_MIN_HEIGHT,
        PANEL_MAX_HEIGHT,
      ),
    };
  } catch {
    return fallback;
  }
}

function savePanelSize(w: number, h: number) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      PANEL_SIZE_KEY,
      JSON.stringify({ width: w, height: h }),
    );
  } catch {
    // quota exceeded or private mode: the panel just opens at its default
    // size next time
  }
}

// The greeting's words are not stored: the panel prints t("welcome") for this
// id, so a reader who changes language, or a history saved before the
// translation, sees it in the language they have now.
const WELCOME_ID = "welcome";
const USER_ROLE = "user";
function makeWelcome(): ChatMessage {
  return { id: WELCOME_ID, role: "assistant", content: "" };
}

// Tool name (lib/ai/chat/stream-protocol.ts) to the aiChat key that says what
// the assistant is doing. A name this build does not know gets toolFallback.
const TOOL_ACTIVITY_KEYS = {
  search_knowledge: "toolSearchKnowledge",
  read_knowledge: "toolReadKnowledge",
  find_checks: "toolFindChecks",
  get_check: "toolGetCheck",
  get_release_notes: "toolGetReleaseNotes",
  get_plans: "toolGetPlans",
  get_product_facts: "toolGetProductFacts",
  list_my_scans: "toolListMyScans",
  get_scan: "toolGetScan",
  get_my_account: "toolGetMyAccount",
  get_my_stats: "toolGetMyStats",
  list_my_api_keys: "toolListMyApiKeys",
  list_my_domains: "toolListMyDomains",
} as const;

function uid(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID)
    return crypto.randomUUID().replace(/-/g, "").slice(0, 16);
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const bytes = new Uint8Array(8);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  }
  return Date.now().toString(36);
}

function newSessionId(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID)
    return crypto.randomUUID();
  if (typeof crypto !== "undefined" && crypto.getRandomValues) {
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const h = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
      "",
    );
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
  }
  return "s-" + Date.now().toString(36);
}

type StoredChat = {
  sessionId: string;
  messages: ChatMessage[];
  savedAt: number;
};

function loadStored(): StoredChat {
  const WELCOME = makeWelcome();
  if (typeof window === "undefined")
    return {
      sessionId: newSessionId(),
      messages: [WELCOME],
      savedAt: Date.now(),
    };
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw)
      return {
        sessionId: newSessionId(),
        messages: [WELCOME],
        savedAt: Date.now(),
      };
    const parsed = JSON.parse(raw) as Partial<StoredChat>;
    if (!parsed.savedAt || Date.now() - parsed.savedAt > MAX_AGE_MS) {
      localStorage.removeItem(STORAGE_KEY);
      return {
        sessionId: newSessionId(),
        messages: [WELCOME],
        savedAt: Date.now(),
      };
    }
    return {
      sessionId: parsed.sessionId || newSessionId(),
      messages: parsed.messages?.length ? parsed.messages : [WELCOME],
      savedAt: parsed.savedAt,
    };
  } catch {
    return {
      sessionId: newSessionId(),
      messages: [WELCOME],
      savedAt: Date.now(),
    };
  }
}

function saveHistory(sessionId: string, messages: ChatMessage[]) {
  if (typeof window === "undefined") return;
  try {
    // Strip context messages: they are large and should not linger in storage
    const filtered = messages.filter((m) => !m.contextCmd);
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ sessionId, messages: filtered, savedAt: Date.now() }),
    );
  } catch {
    // quota exceeded or private mode
  }
}

function persistConversation(sessionId: string, messages: ChatMessage[]) {
  const payload = persistableMessages(messages);
  if (payload.length === 0) return;
  fetch(API.AI_CONVERSATIONS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sessionId, messages: payload }),
  }).catch(() => {});
}

/**
 * Thumbs up or down under a finished reply. Pressing the active one again
 * takes the vote back. Shown only when signed in: a rating belongs to an
 * account, the same way the conversation it rates does.
 */
function ReplyFeedback({
  rating,
  onRate,
}: {
  rating?: 1 | -1;
  onRate: (rating: 1 | -1 | 0) => void;
}) {
  const t = useTranslations("aiChat");
  const button =
    "relative inline-flex h-6 w-6 items-center justify-center rounded-full transition-colors hover:bg-muted after:absolute after:-inset-2 sm:after:hidden";
  return (
    <div
      role="group"
      aria-label={t("feedbackGroup")}
      className="mt-1 flex items-center gap-1"
    >
      <button
        type="button"
        aria-pressed={rating === 1}
        aria-label={t("helpful")}
        title={t("helpful")}
        onClick={() => onRate(rating === 1 ? 0 : 1)}
        className={cn(
          button,
          focus.ring,
          rating === 1
            ? "text-primary"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <ThumbsUp className="h-3 w-3" />
      </button>
      <button
        type="button"
        aria-pressed={rating === -1}
        aria-label={t("notHelpful")}
        title={t("notHelpful")}
        onClick={() => onRate(rating === -1 ? 0 : -1)}
        className={cn(
          button,
          focus.ring,
          rating === -1
            ? "text-foreground"
            : "text-muted-foreground hover:text-foreground",
        )}
      >
        <ThumbsDown className="h-3 w-3" />
      </button>
    </div>
  );
}

function CopyButton({ text }: { text: string }) {
  const t = useTranslations("aiChat");
  const { copied: copiedKey, copy } = useCopyFeedback();
  const copied = copiedKey !== null;

  return (
    <Fragment>
      <button
        type="button"
        onClick={() => void copy(text)}
        // Hover-gated from sm up only, same reasoning as the copy control in
        // components/scanner/dns-records-panel.tsx: a touch device never
        // produces hover, so below that this button was permanently invisible
        // and copying a reply was impossible on a phone. The after: overlay
        // widens the tap area from 20px to 44px without moving the 20px icon
        // box, which would otherwise sit on top of the first line of the reply.
        className="absolute top-1 right-1 h-6 w-6 flex items-center justify-center rounded text-muted-foreground/40 hover:text-muted-foreground hover:bg-muted after:absolute after:-inset-3 sm:after:hidden sm:opacity-0 sm:group-hover:opacity-100 focus-visible:opacity-100 transition-all touch-manipulation"
        title={copied ? t("copied") : t("copy")}
        aria-label={copied ? t("copied") : t("copyMessage")}
      >
        {copied ? (
          <Check className="h-2.5 w-2.5 text-[hsl(var(--success))]" />
        ) : (
          <Copy className="h-2.5 w-2.5" />
        )}
      </button>
      <span role="status" aria-live="polite" className="sr-only">
        {copied ? t("messageCopied") : ""}
      </span>
    </Fragment>
  );
}

// Reveals `raw` word-by-word while `active`.
function useTypewriter(raw: string, active: boolean): string {
  const refState = useRef({ raw, pos: 0, active });
  const [pos, setPos] = useState(0);
  useEffect(() => {
    refState.current.raw = raw;
    refState.current.active = active;
  }, [raw, active]);

  useEffect(() => {
    // Reduced motion shows the reply at once. The global CSS clamp cannot
    // reach this: it is a JS interval, and it also rewrote the log region
    // word by word for however long a reply took.
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!active || reduceMotion) {
      // oxlint-disable-next-line react/set-state-in-effect -- resets the typewriter position when the active prop turns off, gated by that dependency
      setPos(Infinity);
      return;
    }
    setPos(0);
    refState.current.pos = 0;

    const id = window.setInterval(() => {
      const { raw: s, pos: p, active: a } = refState.current;
      if (!a || p >= s.length) return;
      let next = p;
      while (next < s.length && s[next] !== " " && s[next] !== "\n") next++;
      next = Math.min(next + 1, s.length);
      refState.current.pos = next;
      setPos(next);
    }, 38);

    return () => clearInterval(id);
  }, [active]);

  if (!active) return raw;
  return raw.slice(0, pos);
}

function MessageBubble({
  content,
  role,
  isTyping = false,
  failed = false,
}: {
  content: string;
  role: "user" | "assistant";
  isTyping?: boolean;
  failed?: boolean;
}) {
  const answer = useMemo(
    () => (role === "user" ? content : visibleText(content)),
    [content, role],
  );
  const displayContent = useTypewriter(answer, isTyping);

  const isUser = role === "user";

  if (failed) {
    return (
      <div
        role="alert"
        className="flex items-start gap-2 max-w-[92%] mr-auto rounded-lg px-3 py-2 bg-destructive/8 border border-destructive/25 text-[15px] sm:text-sm leading-relaxed text-destructive"
      >
        <LeadingIcon icon={AlertCircle} line="relaxed" />
        <span>{content}</span>
      </div>
    );
  }

  return (
    <div
      className={cn(
        // 15px on a phone, 14px in the desktop panel. The panel is ~420px of a
        // 1900px screen and reads as a widget beside the page, where 14px is
        // right; the same sheet on a phone IS the page, filling the screen, and
        // 14px of prose there is smaller than every other body text in the app.
        "group relative text-[15px] sm:text-sm leading-relaxed wrap-break-word",
        isUser
          ? // rounded-lg, not rounded-2xl: the radius ladder puts a card at lg
            // and the panel these sit inside is itself sm:rounded-lg, so the
            // bubbles were rounder than the surface holding them.
            "ml-auto max-w-[88%] rounded-lg rounded-tr-sm px-3 py-2 bg-primary text-primary-foreground whitespace-pre-wrap"
          : // The reply is not a bubble. In a ~420px panel a bordered box costs
            // roughly 30px of every line, and what goes in it is markdown:
            // headings, lists, tables, fenced code that then has to scroll
            // sideways inside a box inside a panel. The brand-filled bubble
            // sitting opposite says which side is which without a second box.
            // pr-6 keeps the hover copy button off the first line.
            // max-w-full and min-w-0: a wide code block or table scrolls
            // sideways inside its own block (message-content.tsx) instead of
            // stretching this column and with it the sheet.
            "mr-auto w-full max-w-full min-w-0 pr-6 text-foreground",
      )}
    >
      {isUser ? displayContent : <MarkdownContent content={displayContent} />}
      <CopyButton text={answer} />
    </div>
  );
}

// Four, not five. Five full-width chips filled the empty panel from the
// greeting to the composer, so the first thing the assistant showed was a menu
// rather than a conversation. They are plain questions, because that is all the
// chat takes: each one is answered by a lookup the assistant makes for itself,
// the scan list, the release notes, the docs.
function ConversationStarters({ onSelect }: { onSelect: (p: string) => void }) {
  const t = useTranslations("aiChat");
  const prompts = [
    t("starterRecent"),
    t("starterRelease"),
    t("starterCsp"),
    t("starterSelfHost", { app: APP_NAME }),
  ];
  return (
    <div className="mt-3 w-full">
      <div className="space-y-1.5">
        {prompts.map((p) => (
          <button
            key={p}
            type="button"
            onClick={() => onSelect(p)}
            className="group/starter w-full flex items-center gap-2 rounded-md border border-border/50 bg-muted/30 px-3 py-3 sm:py-2 text-left text-sm sm:text-xs leading-snug text-muted-foreground hover:border-primary/30 hover:bg-primary/5 hover:text-foreground transition-colors"
          >
            <span className="min-w-0 flex-1">{p}</span>
            <ArrowUpRight
              className="h-3 w-3 shrink-0 opacity-0 group-hover/starter:opacity-60 transition-opacity"
              aria-hidden="true"
            />
          </button>
        ))}
      </div>
    </div>
  );
}

function ThinkingBubble({ activity }: { activity?: string }) {
  const t = useTranslations("aiChat");
  // No bubble, to match the reply that replaces it: a box that appears for two
  // seconds and then vanishes into unbubbled text is a flicker of chrome.
  // The status region is announced when its words change (a new tool), not on
  // every animation frame; the dots are decoration. motion-safe keeps them
  // still under prefers-reduced-motion.
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="chat-working"
      className="flex items-center gap-1.5 py-1.5"
    >
      {[0, 200, 400].map((delay) => (
        <span
          key={delay}
          aria-hidden="true"
          className="h-1.5 w-1.5 rounded-full bg-muted-foreground/60 motion-safe:animate-pulse"
          style={{ animationDelay: `${delay}ms`, animationDuration: "1.2s" }}
        />
      ))}
      {activity ? (
        <span className="ml-1.5 text-xs text-muted-foreground">{activity}</span>
      ) : (
        <span className="sr-only">{t("statusWorking")}</span>
      )}
    </div>
  );
}

export function ChatWidget({
  defaultOpen = false,
}: {
  /** Set by ChatWidgetMount when the visitor clicked its static launcher, so
   *  the click that loaded this chunk opens the panel too. */
  defaultOpen?: boolean;
}) {
  const t = useTranslations("aiChat");
  const { me, isLoading: authLoading } = useAuth();
  const isLoggedIn = !!me?.userId;
  const viewerId = me?.userId ?? null;
  const pathname = usePathname();

  const [isOpen, setIsOpen] = useState(defaultOpen);
  // The product tour hides this launcher for every step that is not about it,
  // and shows it for the ones that are. Read as a boolean from a module-level
  // store so this widget needs to know nothing about the tour beyond "somebody
  // wants the corner clear"; see lib/tour/tour-chrome.ts for why.
  const tourWantsCornerClear = useTourChromeSuppressed();
  const [kbOffset, setKbOffset] = useState(0);
  // The VISUAL viewport on a phone: the rectangle the user can actually see,
  // which is not the layout viewport `inset-0` fills. On iOS Safari the layout
  // viewport runs underneath the browser's own toolbars, so a full-screen
  // sheet put its composer behind the address bar, and the keyboard then
  // covered whatever was left. Tracking the visual rect and sizing the panel
  // to it makes the sheet exactly as tall as the space there is, keyboard up
  // or down, toolbar collapsed or not. Null until measured, and on any browser
  // without visualViewport, where the h-[100dvh] class is the fallback.
  const [visualRect, setVisualRect] = useState<{
    top: number;
    height: number;
  } | null>(null);
  // Below 640px, the same line the sm classes below switch on. This used to
  // also count a coarse pointer, so a 768px iPad was mobile here while the
  // sm: classes had already turned the sheet into the floating panel: the
  // inline top and height of the sheet then overrode the panel placement.
  // One breakpoint decides all of it now. Read once at mount rather than in an
  // effect: this file only ever runs in the browser (ChatWidgetMount imports
  // it after hydration), and a first render as desktop put the panel
  // pixel width on a phone for a frame.
  const [isMobile, setIsMobile] = useState(
    () =>
      typeof window !== "undefined" &&
      !!window.matchMedia?.(SHEET_QUERY).matches,
  );
  const [sessionId, setSessionId] = useState<string>(
    () => loadStored().sessionId,
  );
  const [messages, setMessages] = useState<ChatMessage[]>(
    () => loadStored().messages,
  );
  const [input, setInput] = useState("");
  const [isStreaming, setIsStreaming] = useState(false);
  const [provider, setProvider] = useState<ProviderInfo | null>(null);
  const [streamingMsgId, setStreamingMsgId] = useState<string | null>(null);
  // The size the user dragged the panel to, kept as typed. What gets rendered
  // is this clamped to `panelRoom` below, so a window that shrinks does not
  // overwrite the preference.
  const [panelWidth, setPanelWidth] = useState(() => loadPanelSize().width);
  const [panelHeight, setPanelHeight] = useState(() => loadPanelSize().height);
  const [panelRoom, setPanelRoom] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const currentSizeRef = useRef({
    w: PANEL_DEFAULT_WIDTH,
    h: PANEL_DEFAULT_HEIGHT,
  });
  // Two-step guard on the header's clear-conversation control.
  const [confirmClear, setConfirmClear] = useState(false);
  const [isPinnedToBottom, setIsPinnedToBottom] = useState(true);
  const scrollRef = useRef<HTMLDivElement>(null);
  const logContentRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // The control that asked for the chat to open, for returning focus to it.
  const openerRef = useRef<HTMLElement | null>(null);
  // Aborts the in-flight chat stream (see streamToMessage) so clearChat doesn't
  // leave an orphaned stream wedging isStreaming=true (which no-ops the next send).
  const streamAbortRef = useRef<AbortController | null>(null);
  // Always points at the current render's sendMessage (defined further down,
  // closing over the latest `messages`), so the AI_CHAT_ASK_EVENT listener
  // below -- which only re-subscribes when isLoggedIn changes, not on every
  // render -- never calls a stale closure holding an outdated message list.
  const sendMessageRef = useRef<(text: string) => Promise<void>>(
    async () => {},
  );

  useEffect(() => {
    const mq = window.matchMedia(SHEET_QUERY);
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  // Track how much room the floating panel has, so it can use a tall window
  // instead of ignoring it and so it stops overflowing a short one.
  useEffect(() => {
    const update = () => setPanelRoom(availablePanelSize());
    update();
    window.addEventListener("resize", update);
    return () => window.removeEventListener("resize", update);
  }, []);

  // Drop a pending clear confirmation when the panel closes, so reopening
  // never lands on "Clear it?" for a decision the user walked away from.
  useEffect(() => {
    if (isOpen) return;
    // oxlint-disable-next-line react/set-state-in-effect -- resets a two-step confirmation on close, gated on isOpen
    setConfirmClear(false);
  }, [isOpen]);

  // How far to lift the launcher so it clears a bar pinned to the bottom of
  // the viewport. The 56px launcher sat at bottom-5 right-5 on every route,
  // which on a phone put it directly on top of the profile page's "Save
  // Changes" button, and on the bottom-right of the pricing, checkout, contact
  // and legal forms. A hard-coded route list would go stale the first time
  // another page grows an action bar, so measure instead: probe what is
  // painted under the launcher's own centre and step above anything fixed
  // that is anchored to the bottom edge. Only runs while the launcher is the
  // thing on screen (the open panel covers that corner itself).
  const [barLift, setBarLift] = useState(0);
  // The lift currently applied, read inside measure() without making it a
  // dependency. measure() has to probe where the launcher would sit UNLIFTED:
  // probing its actual position finds nothing once it has stepped clear, which
  // sets the lift back to 0, which puts it back over the bar, on every DOM
  // mutation. Same reason it re-measures from the base each time rather than
  // adjusting the value it already has.
  const barLiftRef = useRef(0);
  // How far a footer on this page has pushed the launcher up (footer-stop.ts).
  const footerLift = useFooterStop();
  // The open sheet covers a phone, and the launcher is hidden under it.
  const launcherGone = isOpen && isMobile;
  const launcherBottomNow = launcherBottoms(
    barLift,
    isOpen ? 0 : footerLift,
    isOpen,
  );
  usePublishLauncherBottom(
    launcherGone || chatHiddenOn(pathname) ? null : launcherBottomNow,
  );
  useEffect(() => {
    if (isOpen) {
      barLiftRef.current = 0;
      // oxlint-disable-next-line react/set-state-in-effect -- resets the measurement when the panel opens and the probe stops running; gated on isOpen so it fires on the state change, not every render
      setBarLift(0);
      return;
    }
    const el = toggleRef.current;
    if (!el) return;
    let frame = 0;
    const measure = () => {
      frame = 0;
      const applied = barLiftRef.current;
      const r = el.getBoundingClientRect();
      // Not laid out (display: none), so there is nothing to lift.
      if (r.width === 0) {
        barLiftRef.current = 0;
        setBarLift((prev) => (prev === 0 ? prev : 0));
        return;
      }
      // The launcher's unlifted box: what it would cover with barLift at 0.
      const baseBottom = r.bottom + applied;
      const stack = document.elementsFromPoint(
        r.left + r.width / 2,
        r.top + r.height / 2 + applied,
      );
      let lift = 0;
      for (const hit of stack) {
        if (hit === el || hit.contains(el)) continue;
        // Walk up from the hit node, not just the node itself. Every bottom
        // action bar in this app is a `fixed ... pointer-events-none` wrapper
        // around a `pointer-events-auto` card (app/profile/page.tsx's save
        // bar, the two admin unsaved-changes bars, site-notifications,
        // offline-banner). Hit testing skips a pointer-events-none box, so
        // the only node of that pair the probe can ever see is the inner
        // card, which is position: static. Inspecting just the hit node found
        // no fixed element at all and left the lift at 0 on exactly the
        // pages this exists for.
        let node: Element | null = hit;
        while (node && node !== document.body) {
          const position = getComputedStyle(node).position;
          // A phone's sticky bars (the results action bar) sit where the
          // launcher does; a desktop sidebar must not push it around.
          if (position === "fixed" || (isMobile && position === "sticky"))
            break;
          node = node.parentElement;
        }
        if (!node || node === document.body) continue;
        if (node === el || node.contains(el)) continue;
        // A dialog covers the launcher along with the page, so there is
        // nothing to clear. A bottom sheet read as a bar lifted it, and the
        // new offset is written to <html>, which restyles every element in
        // the document while the sheet is still sliding in.
        if (node.closest('[role="dialog"], [role="alertdialog"]')) continue;
        // A bar that publishes its height as a CSS variable is one the
        // launcher's bottom already adds (--vr-cookie-h). Measured before
        // that variable landed, the cookie notice read as a bar to clear and
        // the launcher was lifted by its height twice, parked mid-screen.
        if ((node as HTMLElement).dataset.publishesBottomOffset) continue;
        // A toast stack is placed from the launcher's own bottom. Read as a bar
        // to clear, it lifted the launcher, the stack followed, the probe then
        // missed it and both dropped back, many times a second.
        if ((node as HTMLElement).dataset.ridesLauncher !== undefined) continue;
        const nr = node.getBoundingClientRect();
        // Only a bar sitting along the bottom can collide with a
        // bottom-anchored launcher; a fixed header or a full-screen scrim
        // must not push it around. Measured against the launcher's own base
        // rather than the viewport edge, so a bar already offset by the
        // cookie notice still counts and its offset is not counted twice.
        if (nr.bottom < baseBottom - 8 || nr.top <= 0) continue;
        lift = Math.max(0, baseBottom - nr.top + 12);
        break;
      }
      barLiftRef.current = lift;
      setBarLift((prev) => (prev === lift ? prev : lift));
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    schedule();
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { childList: true, subtree: true });
    // The bottom offsets live in <html>'s style (--vr-cookie-h), which a body
    // subtree observer never sees change.
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["style"],
    });
    window.addEventListener("resize", schedule);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [isOpen, isMobile, pathname]);

  // Deliberately does NOT reflow the page.
  //
  // This used to set `paddingRight = panelWidth + 40` on <body> while the
  // panel was open, to push the page's centred containers out from under it
  // rather than let it cover them. It worked, and the cost was far too high:
  // 460px of padding on a centred container moves the whole document 230px to
  // the left, so opening a support panel re-wrapped every paragraph, resized
  // every image and threw away the reader's place on the page. Closing it did
  // all of that again in reverse. The thing being protected was a corner of
  // one route; the thing being disturbed was every route.
  //
  // So the panel floats over the bottom-right corner, which is what every
  // other chat widget does and what people already expect from that shape. A
  // control the panel happens to cover is one Escape or one click on the
  // launcher away, and that is a much smaller ask than relaying out the page
  // underneath the reader.

  // Wipe in-memory state when the user signs out so no conversation data
  // lingers in the component (localStorage is cleared by clearAuthCache).
  const prevLoggedInRef = useRef(isLoggedIn);
  useEffect(() => {
    const wasLoggedIn = prevLoggedInRef.current;
    prevLoggedInRef.current = isLoggedIn;
    if (wasLoggedIn && !isLoggedIn) {
      try {
        localStorage.removeItem(STORAGE_KEY);
        localStorage.removeItem(PANEL_SIZE_KEY);
      } catch {
        // storage blocked: this page could not have saved a conversation there
      }
      const freshId = newSessionId();
      setSessionId(freshId);
      setMessages([makeWelcome()]);
      setIsOpen(false);
      setInput("");
      setIsStreaming(false);
      setStreamingMsgId(null);
    }
  }, [isLoggedIn]);

  useEffect(() => {
    currentSizeRef.current.w = panelWidth;
  }, [panelWidth]);
  useEffect(() => {
    currentSizeRef.current.h = panelHeight;
  }, [panelHeight]);

  function onWidthResizeStart(e: React.MouseEvent) {
    e.preventDefault();
    const startX = e.clientX;
    const startW = panelWidth;
    // The drag stops at the window edge as well as at the hard ceiling, so it
    // cannot leave a preference the render clamps away again on mouse-up.
    const ceiling = Math.min(PANEL_MAX_WIDTH, availablePanelSize().width);
    function onMove(ev: MouseEvent) {
      setPanelWidth(
        clamp(startW + (startX - ev.clientX), PANEL_MIN_WIDTH, ceiling),
      );
    }
    function onUp() {
      savePanelSize(currentSizeRef.current.w, currentSizeRef.current.h);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  function onHeightResizeStart(e: React.MouseEvent) {
    e.preventDefault();
    const startY = e.clientY;
    const startH = panelHeight;
    const ceiling = Math.min(PANEL_MAX_HEIGHT, availablePanelSize().height);
    function onMove(ev: MouseEvent) {
      setPanelHeight(
        clamp(startH + (startY - ev.clientY), PANEL_MIN_HEIGHT, ceiling),
      );
    }
    function onUp() {
      savePanelSize(currentSizeRef.current.w, currentSizeRef.current.h);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  }

  /**
   * Resizing from the keyboard.
   *
   * Both handles were bare divs carrying an onMouseDown and nothing else: no
   * role, no accessible name, no focus stop, no key handler, and a one-pixel
   * hit area. Resizing the panel was mouse-only, and
   * app/legal/accessibility/page.tsx tells the public that every interactive
   * element can be reached from the keyboard.
   *
   * They are window splitters, so they take the splitter role and the keys it
   * implies. The direction matches the drag rather than the arrow: the panel
   * is anchored bottom-right and these are its left and top edges, so pulling
   * the left edge leftwards is what makes it wider, and ArrowLeft does the
   * same. Both read the same live ceiling the drag does, so neither can leave
   * a size the next render clamps away.
   */
  function onWidthResizeKey(e: React.KeyboardEvent) {
    const step = e.shiftKey ? PANEL_RESIZE_STEP_FAST : PANEL_RESIZE_STEP;
    const ceiling = Math.min(PANEL_MAX_WIDTH, availablePanelSize().width);
    const next = {
      ArrowLeft: panelWidth + step,
      ArrowRight: panelWidth - step,
      Home: PANEL_MIN_WIDTH,
      End: ceiling,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const w = clamp(next, PANEL_MIN_WIDTH, ceiling);
    setPanelWidth(w);
    savePanelSize(w, currentSizeRef.current.h);
  }

  function onHeightResizeKey(e: React.KeyboardEvent) {
    const step = e.shiftKey ? PANEL_RESIZE_STEP_FAST : PANEL_RESIZE_STEP;
    const ceiling = Math.min(PANEL_MAX_HEIGHT, availablePanelSize().height);
    const next = {
      ArrowUp: panelHeight + step,
      ArrowDown: panelHeight - step,
      Home: PANEL_MIN_HEIGHT,
      End: ceiling,
    }[e.key];
    if (next === undefined) return;
    e.preventDefault();
    const h = clamp(next, PANEL_MIN_HEIGHT, ceiling);
    setPanelHeight(h);
    savePanelSize(currentSizeRef.current.w, h);
  }

  useEffect(() => {
    saveHistory(sessionId, messages);
  }, [sessionId, messages]);

  const scrollToBottom = useCallback((smooth = false) => {
    const el = scrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
    setIsPinnedToBottom(true);
  }, []);

  // Following the stream is the default, but scrolling up to re-read
  // something must not be yanked back down on the next token.
  const handleScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const distance = el.scrollHeight - el.scrollTop - el.clientHeight;
    setIsPinnedToBottom(distance < 48);
  }, []);

  useEffect(() => {
    if (isPinnedToBottom) scrollToBottom();
  }, [messages, isPinnedToBottom, scrollToBottom]);

  // The messages array stops changing before the reply stops growing: the
  // typewriter reveals it a word at a time after the last chunk has arrived,
  // and a table or code block can lay out taller a frame later. Watching the
  // column height keeps the newest line in view for as long as the reader is
  // at the bottom, and drops out the moment they scroll up to read.
  useEffect(() => {
    const content = logContentRef.current;
    if (
      !isOpen ||
      !isLoggedIn ||
      !isPinnedToBottom ||
      !content ||
      typeof ResizeObserver === "undefined"
    )
      return;
    const observer = new ResizeObserver(() => scrollToBottom());
    observer.observe(content);
    return () => observer.disconnect();
  }, [isOpen, isLoggedIn, isPinnedToBottom, scrollToBottom]);

  useEffect(() => {
    if (!isOpen) return;
    const t = window.setTimeout(() => scrollToBottom(), 60);
    return () => window.clearTimeout(t);
  }, [isOpen, scrollToBottom]);

  // Fetch provider info eagerly on mount so it's ready before the widget opens.
  // Held until the session has resolved: the answer includes this user's own
  // AI opt-out, and ai-info.ts shares one request with the dashboard and the
  // scan menu, keyed by who is asking.
  useEffect(() => {
    if (authLoading) return;
    let cancelled = false;
    fetchAiInfo(viewerId)
      .then((info) => {
        if (!cancelled) setProvider(info);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [authLoading, viewerId]);

  useEffect(() => {
    if (!isOpen) return;

    // Focus the composer, or the panel itself when the sign-in gate is up
    // and there is no composer to focus.
    const focusTimer = window.setTimeout(() => {
      const el = inputRef.current;
      if (el) el.focus();
      else panelRef.current?.focus();
    }, 80);

    return () => window.clearTimeout(focusTimer);
  }, [isOpen]);

  // The page behind the full-screen sheet, and the visible area the sheet is
  // sized to. Its own effect, keyed on isMobile as well, so turning a phone
  // sideways past 640px releases the lock instead of leaving a desktop panel
  // over a page that cannot scroll.
  useEffect(() => {
    if (!isOpen) return;

    // The body scroll lock exists for the mobile bottom sheet: iOS Safari
    // rubber-bands the page behind a fixed sheet and moves the viewport under
    // the keyboard. On a pointer device it is not only unnecessary, it is
    // harmful. globals.css keeps a permanent scrollbar gutter on <html>, and
    // `position: fixed` on <body> collapses the document height, which
    // removes that gutter and shifts the whole page sideways as the panel
    // opens. So: only lock where the sheet actually needs it.
    const isSheet = isMobile;

    const scrollY = window.scrollY;
    const startPath = window.location.pathname;
    if (isSheet) {
      const s = document.body.style;
      s.position = "fixed";
      s.top = `-${scrollY}px`;
      s.left = "0";
      s.right = "0";
      s.width = "100%";
    }

    const vv = window.visualViewport;
    const update = () => {
      if (!vv) return;
      // offsetTop accounts for iOS viewport scroll (e.g. form assist bar)
      const kb = Math.max(0, window.innerHeight - vv.height - vv.offsetTop);
      setKbOffset(kb);
      // The rect the sheet is sized to. offsetTop moves with the page under
      // the visual viewport, so it has to be carried through rather than
      // assumed zero, or the panel drifts off the top of the screen the moment
      // iOS scrolls the layout viewport under the form assist bar.
      setVisualRect({ top: vv.offsetTop, height: vv.height });
    };
    if (isSheet) {
      vv?.addEventListener("resize", update);
      vv?.addEventListener("scroll", update);
      update();
    }

    return () => {
      if (isSheet) {
        // Clear only the properties this effect set, so an inline style put
        // on <body> by anything else survives.
        const s = document.body.style;
        s.position = "";
        s.top = "";
        s.left = "";
        s.right = "";
        s.width = "";
        // instant, because app/globals.css sets scroll-behavior: smooth on
        // <html>: a plain scrollTo here would glide back to where the reader
        // was instead of being there when the sheet is gone.
        // Not after a link in a reply has changed the page: the new page
        // starts at the top, and the offset of the old page would carry over.
        if (window.location.pathname === startPath)
          window.scrollTo({ top: scrollY, left: 0, behavior: "instant" });
        vv?.removeEventListener("resize", update);
        vv?.removeEventListener("scroll", update);
      }
      setKbOffset(0);
      setVisualRect(null);
    };
  }, [isOpen, isMobile]);

  // The system back gesture closes the sheet instead of leaving the page.
  //
  // One history entry is pushed when the sheet opens, and popstate closes it.
  // When it is closed some other way (the close control, Escape, a link inside
  // a reply) the entry is taken back off, so the next Back does what the
  // reader expects instead of spending a press on a sheet that is already
  // gone. The push waits a tick: React strict mode runs this effect, tears it
  // down and runs it again before paint, and a back() issued by that first
  // teardown would land after the second push and close the sheet.
  useEffect(() => {
    if (!isOpen || !isMobile) return;
    let pushed = false;
    let popped = false;
    const timer = window.setTimeout(() => {
      window.history.pushState({ vrAiChat: true }, "");
      pushed = true;
    }, 0);
    const onPop = () => {
      popped = true;
      setIsOpen(false);
    };
    window.addEventListener("popstate", onPop);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("popstate", onPop);
      // Only while the entry is still on top: after a link inside a reply the
      // top entry is the new page, and going back would leave it.
      if (pushed && !popped && window.history.state?.vrAiChat) {
        window.history.back();
      }
    };
  }, [isOpen, isMobile]);

  // A link in a reply takes the reader to another page. The sheet covers the
  // whole screen, so it has to get out of the way or the page they asked for
  // loads underneath it. The desktop panel sits beside the page and stays.
  const lastPathname = useRef(pathname);
  useEffect(() => {
    if (lastPathname.current === pathname) return;
    lastPathname.current = pathname;
    // oxlint-disable-next-line react/set-state-in-effect -- closes the sheet when the route changes, gated on the pathname actually differing from the last one
    if (isMobile) setIsOpen(false);
  }, [pathname, isMobile]);

  // Scroll messages to bottom whenever the keyboard appears
  useEffect(() => {
    if (kbOffset <= 0) return;
    const t = window.setTimeout(() => scrollToBottom(true), 100);
    return () => window.clearTimeout(t);
  }, [kbOffset, scrollToBottom]);

  useEffect(() => {
    if (!isOpen) return;
    const handler = (e: MouseEvent) => {
      const t = e.target as Node | null;
      if (!t) return;
      // The launcher is the close control on desktop, so a click on it must
      // not also register as "outside" or the two would cancel out.
      if (toggleRef.current?.contains(t)) return;
      if (panelRef.current && !panelRef.current.contains(t)) {
        setIsOpen(false);
      }
    };
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") {
        setIsOpen(false);
        return;
      }
      // Only the sheet is modal. The desktop panel is a companion beside the
      // page and Tab is meant to leave it.
      if (isMobile && panelRef.current) trapTabKey(e, panelRef.current);
    };
    document.addEventListener("mousedown", handler);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", handler);
      document.removeEventListener("keydown", onKey);
    };
  }, [isOpen, isMobile]);

  // aria-modal on the sheet promises the page behind it is inert. The trap
  // above only closes the keyboard half: a swipe or a virtual cursor still
  // reached the page. The sheet is its own body child, so the shared helper
  // hides every other one for as long as it is up. Not for the desktop
  // panel, which is a companion beside the page.
  useInertBackground(isOpen && isMobile, panelRef);

  // Opens the panel and, once signed in, sends a pre-seeded prompt on
  // behalf of another component (see lib/ai/chat-bridge.ts) -- the "Ask
  // about this" button under an AI scan summary dispatches this instead of
  // duplicating chat UI of its own.
  //
  // An empty prompt is the plain open-the-chat request
  // (components/ai-chat/open-chat.ts): the More sheet and the public phone menu
  // open it this way, and nothing is sent.
  useEffect(() => {
    function onAsk(e: Event) {
      const detail = (e as CustomEvent<AiChatAskDetail>).detail;
      if (!detail) return;
      // Whatever had the focus when the request came in is where it goes back
      // to on close. A control that has since unmounted (the public menu
      // closes itself first) falls back to the launcher.
      // Not when it is already open: the active element is then inside the
      // panel and would replace the real opener.
      const from = document.activeElement;
      if (!panelRef.current?.contains(from))
        openerRef.current =
          from instanceof HTMLElement && from !== document.body ? from : null;
      setIsOpen(true);
      if (detail.prompt && isLoggedIn)
        void sendMessageRef.current(detail.prompt);
    }
    window.addEventListener(AI_CHAT_ASK_EVENT, onAsk);
    return () => window.removeEventListener(AI_CHAT_ASK_EVENT, onAsk);
  }, [isLoggedIn]);

  // Focus goes back to the control that opened the panel, but only after it
  // has actually been opened once, so the launcher does not steal focus on
  // first paint. The launcher itself is the fallback.
  const hasOpenedRef = useRef(false);
  useEffect(() => {
    if (isOpen) {
      hasOpenedRef.current = true;
      return;
    }
    if (!hasOpenedRef.current) return;
    const opener = openerRef.current;
    openerRef.current = null;
    (opener?.isConnected ? opener : toggleRef.current)?.focus();
  }, [isOpen]);

  const clearChat = useCallback(() => {
    // Abort any in-flight stream first, else it keeps isStreaming=true after the
    // messages are reset and the next send no-ops until the orphan finishes.
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    setIsStreaming(false);
    setStreamingMsgId(null);
    localStorage.removeItem(STORAGE_KEY);
    const freshId = newSessionId();
    setSessionId(freshId);
    setMessages([makeWelcome()]);
  }, []);

  // Input is already hard-capped at AI_CHAT_MAX_INPUT_LENGTH (maxLength prop
  // plus the truncating slice() on change), so it can reach the limit but
  // never exceed it. "At the limit" is a full input, not an invalid one, it
  // must not block sending.
  const atLimit = input.length >= AI_CHAT_MAX_INPUT_LENGTH;
  const canSend = input.trim().length > 0 && !isStreaming;

  const autoResize = useCallback(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    // A scrollbar should only ever appear once content actually exceeds the
    // 140px cap. Leaving overflow-y-auto on unconditionally showed a
    // scrollbar track even on a near-empty input, since a couple of pixels
    // of sub-pixel/border rounding in scrollHeight vs. the set height was
    // enough to make the browser think it was scrollable.
    const overflowing = el.scrollHeight > 140;
    el.style.height = Math.min(el.scrollHeight, 140) + "px";
    el.style.overflowY = overflowing ? "auto" : "hidden";
  }, []);

  useEffect(() => {
    autoResize();
  }, [input, autoResize]);

  const handleInputChange = useCallback((val: string) => {
    setInput(val.slice(0, AI_CHAT_MAX_INPUT_LENGTH));
  }, []);

  function updateMessage(id: string, patch: (m: ChatMessage) => ChatMessage) {
    setMessages((prev) => prev.map((m) => (m.id === id ? patch(m) : m)));
  }

  async function streamToMessage(
    aiMessages: { role: string; content: string }[],
    aiMsgId: string,
    messageIndex: number,
  ): Promise<void> {
    const controller = new AbortController();
    streamAbortRef.current = controller;
    const res = await fetch(API.AI_CHAT, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        messages: aiMessages,
        sessionId,
        messageIndex,
      }),
      signal: controller.signal,
    });

    const providerName = res.headers.get("X-AI-Provider-Name");
    const modelName = res.headers.get("X-AI-Model");
    if (providerName) {
      setProvider((prev) =>
        prev
          ? {
              ...prev,
              provider: providerName || prev.provider,
              model: modelName || prev.model,
            }
          : {
              configured: true,
              provider: providerName || "AI",
              model: modelName || "",
            },
      );
    }

    if (!res.ok) {
      // The route's own sentence is English, so the status picks the words.
      updateMessage(aiMsgId, (m) => ({
        ...m,
        content: t(
          res.status === 401
            ? "errorSignedOut"
            : res.status === 429
              ? "errorRateLimited"
              : res.status === 403
                ? "errorRestricted"
                : res.status === 503
                  ? "errorUnavailable"
                  : "errorRequest",
        ),
        failed: true,
        activity: undefined,
      }));
      return;
    }

    // One JSON event per line (lib/ai/chat/stream-protocol.ts). Reasoning is
    // never one of them: the server drops it before the reply leaves.
    const reader = res.body?.getReader();
    const decoder = new TextDecoder();
    const events = createChatEventDecoder();
    let text = "";
    let sawError = false;
    let hitLength = false;
    const apply = (chunk: string, final = false) => {
      const batch = final ? events.flush() : events.feed(chunk);
      for (const event of batch) {
        if (event.type === "text") {
          text += event.text;
          updateMessage(aiMsgId, (m) => ({
            ...m,
            content: m.content + event.text,
            activity: undefined,
          }));
        } else if (event.type === "tool") {
          updateMessage(aiMsgId, (m) => ({
            ...m,
            activity: t(
              TOOL_ACTIVITY_KEYS[
                event.name as keyof typeof TOOL_ACTIVITY_KEYS
              ] ?? "toolFallback",
            ),
          }));
        } else if (event.type === "error") {
          sawError = true;
          hitLength = event.reason === "length";
        }
      }
    };
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        apply(decoder.decode(value, { stream: true }));
      }
      apply(decoder.decode(), true);
    }

    // A reply that never produced words is a failure, not an answer still
    // on its way: without this the typing dots stayed up forever.
    if (!text.trim()) {
      updateMessage(aiMsgId, (m) => ({
        ...m,
        content: t(sawError ? "errorRequest" : "errorNoAnswer"),
        failed: true,
        activity: undefined,
      }));
    } else if (sawError) {
      updateMessage(aiMsgId, (m) => ({
        ...m,
        content: `${m.content}\n\n_${t(hitLength ? "errorCutOff" : "errorStopped")}_`,
      }));
    }
    setMessages((prev) => {
      persistConversation(sessionId, prev);
      return prev;
    });
  }

  async function rateReply(m: ChatMessage, rating: 1 | -1 | 0) {
    if (m.index === undefined) return;
    const previous = m.rating;
    updateMessage(m.id, (x) => ({
      ...x,
      rating: rating === 0 ? undefined : rating,
    }));
    try {
      const res = await fetch(API.AI_FEEDBACK, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sessionId, messageIndex: m.index, rating }),
      });
      if (!res.ok) throw new Error(String(res.status));
    } catch {
      updateMessage(m.id, (x) => ({ ...x, rating: previous }));
    }
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      if (canSend) handleSubmit(e);
    }
  }

  async function sendMessage(text: string) {
    const trimmed = text.trim();
    if (!trimmed || isStreaming) return;

    setInput("");
    autoResize();
    inputRef.current?.focus();

    const userMsg: ChatMessage = {
      id: uid(),
      role: "user",
      content: trimmed,
    };
    const aiMsgId = uid();
    // Where the reply will sit in the saved transcript: right after the
    // question, counting only what persistableMessages keeps.
    const replyIndex = persistableMessages([...messages, userMsg]).length;

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: aiMsgId, role: "assistant", content: "", index: replyIndex },
    ]);
    setIsStreaming(true);
    setStreamingMsgId(aiMsgId);

    try {
      await streamToMessage(
        buildAiMessages([...messages, userMsg]),
        aiMsgId,
        replyIndex,
      );
    } catch (err) {
      if ((err as { name?: string })?.name === "AbortError") return;
      updateMessage(aiMsgId, (m) => ({
        ...m,
        content: t("errorNetwork"),
        failed: true,
        activity: undefined,
      }));
    } finally {
      setIsStreaming(false);
      setStreamingMsgId(null);
    }
  }

  async function handleSubmit(
    e: FormEvent<HTMLFormElement> | KeyboardEvent<HTMLTextAreaElement>,
  ) {
    e.preventDefault();
    if (!canSend) return;
    await sendMessage(input);
  }

  useEffect(() => {
    sendMessageRef.current = sendMessage;
  });

  const providerLabel =
    provider?.provider && provider.provider !== "Custom LLM"
      ? provider.provider
      : provider?.model
        ? provider.model
        : null;

  // Anything beyond the canned welcome. Nothing to clear before that.
  const hasConversation = messages.some((m) => m.id !== WELCOME_ID);

  const shownMessages = useMemo(
    () =>
      messages
        .filter((m) => !m.contextCmd)
        .map((m) =>
          m.id === WELCOME_ID
            ? { ...m, content: t("welcome", { name: BOT_NAME, app: APP_NAME }) }
            : m,
        ),
    [messages, t],
  );

  // The rendered size: the remembered preference, never larger than the room
  // the window actually has.
  const appliedWidth = Math.min(panelWidth, panelRoom?.width ?? panelWidth);
  const appliedHeight = Math.min(panelHeight, panelRoom?.height ?? panelHeight);

  if (provider?.aiDisabled) return null;
  // Why these areas have no chat button: see chat-visibility.ts. The mount
  // already skips loading this file there; this covers a client-side
  // navigation into one of them after it loaded.
  if (chatHiddenOn(pathname)) return null;

  return (
    <>
      {/* Panel */}
      {isOpen && (
        <div
          ref={panelRef}
          style={
            isMobile
              ? // Sized to the rectangle the phone can actually show, not to
                // the layout viewport. This replaces a `bottom: kbOffset` +
                // `maxHeight: innerHeight - kbOffset` pair that only engaged
                // once the keyboard was already up: with the keyboard down and
                // Safari's toolbars showing, the panel still ran under them and
                // the composer was unreachable. innerHeight was also read
                // during render, so it never updated on rotation.
                {
                  ...(visualRect
                    ? { top: visualRect.top, height: visualRect.height }
                    : undefined),
                  // The notch edges in landscape. The header and the composer
                  // pad themselves for the top and bottom; the sides belong to
                  // the sheet, so a line of text never runs under a camera
                  // cut-out.
                  paddingLeft: "env(safe-area-inset-left, 0px)",
                  paddingRight: "env(safe-area-inset-right, 0px)",
                }
              : { width: appliedWidth, height: appliedHeight }
          }
          className={cn(
            // Mobile: full screen, edge to edge. 100dvh rather than inset-0,
            // because inset-0 resolves against the layout viewport, which on
            // iOS Safari extends behind the browser chrome. dvh is the
            // no-JavaScript floor; the style prop above refines it to the
            // measured visual viewport as soon as there is a measurement.
            "fixed inset-x-0 top-0 h-[100dvh] z-50",
            "flex flex-col",
            // Desktop: floating popup anchored bottom-right, sized by the
            // resizable panelWidth/panelHeight state via the style prop
            "sm:inset-x-auto sm:top-auto sm:h-auto sm:right-5 sm:bottom-20",
            // The modal grammar's own surface (components/ui/modal-grammar.ts):
            // rounded-lg per the radius ladder, a bare --border edge, shadow-lg.
            // It was rounded-xl with a border-border/60 hairline and
            // `shadow-2xl shadow-black/50`, which in the light theme painted a
            // heavy black halo around a light panel. On desktop this widget is
            // not a modal (no scrim, no focus trap, the page stays usable
            // behind it), but it is a floating surface over the app and it
            // should be made of the same material as one. Below sm it is the
            // full-screen sheet and is modal: focus trapped, page locked.
            "sm:rounded-lg",
            "border bg-card",
            "shadow-lg",
            "overflow-hidden",
          )}
          role="dialog"
          // Modal only as the full-screen sheet, where the page behind it is
          // locked and unreachable. The desktop panel leaves the page usable.
          aria-modal={isMobile ? true : undefined}
          aria-label={t("panelLabel", { name: BOT_NAME })}
          tabIndex={-1}
          {...tourAnchor("chatPanel")}
        >
          {/* Resize handle, desktop only: the left edge sets width */}
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("resizeWidthLabel")}
            aria-valuenow={Math.round(appliedWidth)}
            aria-valuemin={PANEL_MIN_WIDTH}
            aria-valuemax={PANEL_MAX_WIDTH}
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a separator that resizes is a control: arrow keys move it
            tabIndex={0}
            onMouseDown={onWidthResizeStart}
            onKeyDown={onWidthResizeKey}
            className={cn(
              "hidden sm:block absolute left-0 top-0 bottom-0 w-1 cursor-col-resize z-10 hover:bg-primary/20 transition-colors rounded-l-lg",
              focus.ring,
            )}
            title={t("resizeWidthHint")}
          />
          {/* Resize handle, desktop only: the top edge sets height */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label={t("resizeHeightLabel")}
            aria-valuenow={Math.round(appliedHeight)}
            aria-valuemin={PANEL_MIN_HEIGHT}
            aria-valuemax={PANEL_MAX_HEIGHT}
            // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex -- a separator that resizes is a control: arrow keys move it
            tabIndex={0}
            onMouseDown={onHeightResizeStart}
            onKeyDown={onHeightResizeKey}
            className={cn(
              "hidden sm:block absolute top-0 left-0 right-0 h-1 cursor-row-resize z-10 hover:bg-primary/20 transition-colors rounded-t-lg",
              focus.ring,
            )}
            title={t("resizeHeightHint")}
          />
          {/* Header. Top padding grows for the notch/status bar now that the
              mobile sheet reaches the very top edge of the screen. */}
          <div
            className="flex items-center justify-between gap-2 px-4 py-3 border-b border-border/40 bg-card shrink-0"
            style={{
              paddingTop: "max(0.75rem, env(safe-area-inset-top, 0px))",
            }}
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="relative shrink-0">
                {/* CONFIG_LOGO_URL, not a hardcoded /favicon.svg, so a
                    self-hoster's own mark reaches the chat header too. */}
                {/* oxlint-disable-next-line @next/next/no-img-element */}
                <img
                  src={CONFIG_LOGO_URL}
                  alt={APP_NAME}
                  className="h-6 w-6 rounded-full"
                />
                <span className="absolute -bottom-0.5 -right-0.5 h-2 w-2 rounded-full bg-[hsl(var(--success))] border-2 border-card" />
              </div>
              <div className="min-w-0">
                <p className="text-sm font-mono font-semibold tracking-tight leading-none">
                  {BOT_NAME}
                </p>
                <p className="text-[10px] text-muted-foreground mt-0.5 leading-none">
                  {t("role")}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {/* The provider name used to sit here as a bare chip reading
                  "MiniMax", which tells a visitor nothing. It moved to the
                  footer, where there is room to say what it is.

                  Clear is guarded and only appears once there is something to
                  clear: it was a one-click, undoable-by-nobody delete of the
                  whole conversation, sitting alone in the corner of the
                  header. */}
              {hasConversation &&
                (confirmClear ? (
                  <div className="flex items-center gap-1">
                    <span className="hidden sm:inline text-[11px] text-muted-foreground">
                      {t("clearPrompt")}
                    </span>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => setConfirmClear(false)}
                      className="h-11 sm:h-8 px-2 text-[11px] text-muted-foreground hover:text-foreground touch-manipulation"
                    >
                      {t("clearCancel")}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => {
                        setConfirmClear(false);
                        clearChat();
                      }}
                      className="h-11 sm:h-8 px-2 text-[11px] text-destructive hover:text-destructive hover:bg-destructive/10 touch-manipulation"
                    >
                      {t("clearConfirm")}
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setConfirmClear(true)}
                    className="h-11 w-11 sm:h-8 sm:w-8 p-0 text-muted-foreground/50 hover:text-foreground touch-manipulation"
                    title={t("clearConversation")}
                    aria-label={t("clearConversation")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                ))}
              {/* Mobile only: the panel is a full-screen sheet here and the
                  launcher is hidden under it, so this is the top-right
                  close a user expects on that layout, 44px. Desktop closes
                  via the launcher button, which becomes an X while the panel
                  is open, so this is redundant there. Not dimmed: it is the
                  only visible way out of a screen that covers the page. */}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setIsOpen(false)}
                className="h-11 w-11 p-0 text-muted-foreground hover:text-foreground touch-manipulation sm:hidden"
                aria-label={t("close")}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </div>

          {/* Sign-in gate */}
          {!isLoggedIn ? (
            <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6 py-10 text-center">
              <div className="h-12 w-12 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center">
                <Lock className="h-5 w-5 text-primary/60" />
              </div>
              <div className="space-y-1.5">
                <p className="text-sm font-semibold">{t("gateTitle")}</p>
                <p className="text-xs text-muted-foreground leading-relaxed">
                  {t("gateBody", { app: APP_NAME })}
                </p>
              </div>
              <Button asChild size="sm" className="px-5">
                <a href="/login">{t("signIn")}</a>
              </Button>
            </div>
          ) : (
            <>
              {/* Messages */}
              <div className="relative flex-1 min-h-0">
                {/* role="log" + aria-live: the whole point of this panel is
                    that replies arrive on their own, and without a live
                    region a screen-reader user got no signal that anything
                    had been said at all. "log" rather than "status" because
                    the content is an accumulating transcript, not a single
                    replaced value, and aria-relevant="additions text" keeps
                    the token-by-token stream from re-reading the message
                    every time it grows. */}
                <div
                  ref={scrollRef}
                  onScroll={handleScroll}
                  role="log"
                  aria-live="polite"
                  aria-relevant="additions text"
                  aria-busy={isStreaming}
                  aria-label={t("logLabel", { name: BOT_NAME })}
                  className="h-full overflow-y-auto overscroll-contain"
                  style={
                    { WebkitOverflowScrolling: "touch" } as React.CSSProperties
                  }
                >
                  {/* The padded column the messages sit in. Its height is what
                      the resize observer above watches, so a reply growing
                      word by word keeps the newest line in view while the
                      reader is at the bottom. min-w-0 keeps a wide code block
                      or table scrolling inside its own bubble instead of
                      stretching the sheet. */}
                  <div
                    ref={logContentRef}
                    className="min-w-0 px-4 sm:px-3 py-4 space-y-4 sm:space-y-3"
                  >
                    {shownMessages.map((m) => (
                      <div
                        key={m.id}
                        className={cn(
                          "flex flex-col",
                          m.role === "user" ? "items-end" : "items-start",
                        )}
                      >
                        {/* Which side is which is carried by alignment and
                            colour, neither of which a screen reader reads. */}
                        <span className="sr-only">
                          {m.role === "user"
                            ? t("speakerYou")
                            : t("speakerBot", { name: BOT_NAME })}
                        </span>
                        {(() => {
                          // The dots stay under the reply for as long as the
                          // request is open: before the first word, between
                          // steps, and while a tool runs.
                          const working =
                            m.role === "assistant" &&
                            !m.failed &&
                            m.id === streamingMsgId;
                          return m.role === "assistant" &&
                            !m.failed &&
                            m.content === "" ? (
                            <ThinkingBubble activity={m.activity} />
                          ) : (
                            <>
                              <MessageBubble
                                content={m.content}
                                role={m.role}
                                isTyping={m.id === streamingMsgId}
                                failed={m.failed}
                              />
                              {working && (
                                <ThinkingBubble activity={m.activity} />
                              )}
                            </>
                          );
                        })()}
                        {isLoggedIn &&
                          m.role !== USER_ROLE &&
                          m.index !== undefined &&
                          !m.failed &&
                          m.content.trim() !== "" &&
                          m.id !== streamingMsgId && (
                            <ReplyFeedback
                              rating={m.rating}
                              onRate={(r) => void rateReply(m, r)}
                            />
                          )}
                        {m.id === WELCOME_ID && messages.length === 1 && (
                          <ConversationStarters
                            onSelect={(p) => sendMessage(p)}
                          />
                        )}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Reappears once you scroll away from the live edge, so
                  reading back through history doesn't fight the stream. */}
                {!isPinnedToBottom && (
                  <button
                    type="button"
                    onClick={() => scrollToBottom(true)}
                    className="absolute bottom-3 right-3 flex items-center gap-1 pl-2.5 pr-3 py-1.5 rounded-full text-xs font-medium bg-card border border-border/60 text-foreground shadow-md hover:bg-muted transition-colors focus:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                    {t("latest")}
                  </button>
                )}
              </div>

              {/* Input area */}
              <div className="relative shrink-0">
                <form
                  onSubmit={handleSubmit}
                  className="px-3 pt-2 pb-2 border-t border-border/40 bg-card/80 backdrop-blur-xs"
                  style={{
                    // The home-indicator inset only while the keyboard is
                    // down: with it up the keyboard sits where the indicator
                    // was, and the inset left a gap under the composer.
                    paddingBottom:
                      kbOffset > 0
                        ? "0.5rem"
                        : "calc(0.5rem + env(safe-area-inset-bottom, 0px))",
                  }}
                >
                  <div className="flex items-end gap-2">
                    <textarea
                      ref={inputRef}
                      value={input}
                      onChange={(e) => {
                        handleInputChange(e.target.value);
                        autoResize();
                      }}
                      onKeyDown={handleKeyDown}
                      placeholder={t("composerPlaceholder")}
                      aria-label={t("composerLabel", { name: BOT_NAME })}
                      {...tourAnchor("chatComposer")}
                      // Not disabled while a reply streams: disabling it threw
                      // focus out of the composer on every send. Only sending
                      // is gated (canSend).
                      maxLength={AI_CHAT_MAX_INPUT_LENGTH}
                      rows={1}
                      style={{ maxHeight: "140px" }}
                      className={cn(
                        // iOS Safari auto-zooms the whole page on focus for any
                        // input/textarea with a computed font-size under 16px.
                        // text-base (16px) below sm: avoids that; sm:text-sm
                        // keeps the tighter desktop size where zoom never fires.
                        // rounded-md, not rounded-xl: a control, and it sat
                        // inside a rounded-lg panel with a larger radius than
                        // the surface holding it.
                        // min-h-11 (44px) on a phone to match the send button,
                        // 36px from sm up.
                        "flex-1 min-w-0 min-h-11 sm:min-h-9 text-base sm:text-sm bg-muted/40 border rounded-md px-3 py-2 resize-none overflow-y-hidden",
                        "placeholder:text-muted-foreground/40 leading-snug outline-hidden",
                        "transition-colors focus:border-foreground/35 focus:bg-muted/60",
                        "disabled:opacity-50",
                        atLimit ? "border-destructive/40" : "border-border/40",
                      )}
                      autoComplete="off"
                    />
                    <Button
                      type="submit"
                      size="sm"
                      disabled={!canSend}
                      className="relative h-11 w-11 sm:h-9 sm:w-9 p-0 shrink-0 rounded-md touch-manipulation"
                      aria-label={t("send")}
                    >
                      {isStreaming ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Send className="h-3.5 w-3.5" />
                      )}
                    </Button>
                  </div>
                  {input.length > AI_CHAT_MAX_INPUT_LENGTH * 0.75 && (
                    <p
                      className={cn(
                        "mt-1 text-[10px] text-right tabular-nums",
                        atLimit
                          ? "text-destructive"
                          : "text-muted-foreground/50",
                      )}
                    >
                      {input.length}/{AI_CHAT_MAX_INPUT_LENGTH}
                    </p>
                  )}
                </form>
              </div>

              {/* Footer. The model name lives here now rather than as a chip
                  in the header: a self-hoster can point this at any provider,
                  so which one answered is worth showing, but "MiniMax" on its
                  own beside the assistant's name read as a second brand. */}
              {/* Folded away while the on-screen keyboard is up. The sheet is
                  already sized to the visual viewport, so with a keyboard
                  covering half the screen this row was spending a fifth of
                  what was left on a standing disclaimer, pushing the reply the
                  user is waiting on off the top. It comes back the moment the
                  keyboard does, which is when there is room to read it. */}
              {kbOffset > 0 ? null : (
                <div className="flex items-center gap-2 px-3 py-1.5 border-t border-border/20 shrink-0">
                  <p className="min-w-0 text-[11px] sm:text-[10px] text-muted-foreground/40 leading-snug">
                    {t("disclaimer")}
                  </p>
                  {providerLabel && (
                    <span
                      className="ml-auto shrink-0 max-w-[45%] truncate text-[11px] sm:text-[10px] text-muted-foreground/40"
                      title={t("providerTitle", { provider: providerLabel })}
                    >
                      {t("providerVia", { provider: providerLabel })}
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* Launcher. Mounted so it can double as the desktop close control: once
          open, it swaps to an X in the same spot rather than disappearing.
          On a phone it rides above the tab bar and is hidden while the
          full-screen sheet is open (the sheet has its own close control); the
          More sheet and the public phone menu open the same sheet through
          openAiChat(). Its look, offset and footer stop are in
          chat-launcher.tsx and footer-stop.ts.

          The one thing that takes it away entirely is the product tour, and
          only while the tour is on a step about something else: a filled brand
          circle glowing through the tour's scrim beside a callout pointing
          somewhere else reads as a rendering fault. Unmounting the button
          rather than hiding the whole widget keeps an open conversation
          intact, and it shifts no layout because everything here is fixed. The
          tour clears the flag when it pauses, ends or unmounts, so this is
          never gone for longer than the tour is running. */}
      {tourWantsCornerClear ? null : (
        <>
          <LauncherCallout
            open={isOpen}
            onOpen={() => setIsOpen(true)}
            style={launcherStyle(barLift, isOpen ? 0 : footerLift)}
          />
          <button
            ref={toggleRef}
            onClick={() => setIsOpen((v) => !v)}
            // barLift clears the bottom action bar of a page and footerLift stops
            // the launcher at a footer; inline because both are runtime
            // measurements. Open, it stays put: the panel is anchored to the
            // viewport, and a launcher that had ridden up with the footer would
            // be drawn across it.
            style={launcherStyle(barLift, isOpen ? 0 : footerLift)}
            className={cn(
              LAUNCHER_CLASS,
              // An open panel leaves its close button alone; only the closed
              // bubble steps aside for a toast.
              !isOpen && LAUNCHER_TOAST_HIDE,
              launcherGone && "max-sm:hidden",
            )}
            aria-label={
              isOpen
                ? t("launcherClose")
                : t("launcherOpen", { name: BOT_NAME })
            }
            aria-expanded={isOpen}
            {...tourAnchor("chatLauncher")}
          >
            <LauncherFace open={isOpen} />
          </button>
        </>
      )}
    </>
  );
}
