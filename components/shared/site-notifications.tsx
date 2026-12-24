"use client";

import React, { useState, useEffect, useCallback, useRef } from "react";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import {
  X,
  ExternalLink,
  AlertCircle,
  CheckCircle2,
  AlertTriangle,
  Info,
  Megaphone,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn, safeHref } from "@/lib/ui/utils";
import { usePublishToastPresence } from "@/components/ui/toast-presence";
import {
  LAUNCHER_BOTTOM_PHONE_VAR,
  LAUNCHER_CLEAR_VAR,
  LAUNCHER_BOTTOM_VAR,
  toastViewportMetrics as metrics,
} from "@/lib/ui/overlay-offsets";
import { STAFF_ROLES } from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import { matchesPathPattern } from "@/lib/notifications/match-path";
import { ModalShell } from "@/components/ui/modal-shell";
import { fetchActiveNotifications } from "@/components/shared/active-notifications";

const STAFF_ROLE_VALUES = Object.values(STAFF_ROLES);

interface Notification {
  id: number;
  cookie_id: string;
  title: string;
  message: string;
  type: "banner" | "modal" | "toast" | "bell";
  variant: "info" | "success" | "warning" | "error";
  path_pattern: string | null;
  is_dismissible: boolean;
  dismiss_duration_hours?: number | null;
  action_label?: string | null;
  action_url?: string | null;
  action_external?: boolean;
  action_label_2?: string | null;
  action_url_2?: string | null;
  action_external_2?: boolean;
}

// Cookie utilities for per-notification dismiss tracking
function getCookie(name: string): string | null {
  if (typeof document === "undefined") return null;
  const value = `; ${document.cookie}`;
  const parts = value.split(`; ${name}=`);
  if (parts.length === 2) return parts.pop()?.split(";").shift() || null;
  return null;
}

function setCookie(name: string, value: string, hours?: number | null): void {
  if (typeof document === "undefined") return;
  let expires = "";
  if (hours) {
    const date = new Date();
    date.setTime(date.getTime() + hours * 60 * 60 * 1000);
    expires = `; expires=${date.toUTCString()}`;
  } else {
    // Default to 30 days if no duration specified
    const date = new Date();
    date.setTime(date.getTime() + 30 * 24 * 60 * 60 * 1000);
    expires = `; expires=${date.toUTCString()}`;
  }
  document.cookie = `${name}=${value}${expires}; path=/; SameSite=Lax`;
}

function isNotificationDismissed(cookieId: string): boolean {
  return getCookie(`dismissed_${cookieId}`) === "1";
}

function dismissNotification(
  cookieId: string,
  durationHours?: number | null,
): void {
  setCookie(`dismissed_${cookieId}`, "1", durationHours);
}

/** How long a toast stays up when nothing is holding it. */
const TOAST_MS = 6000;
/** A toast carrying an action link gets time to be read, reached and used. */
const TOAST_WITH_ACTION_MS = 20000;

export function toastDuration(
  n: Pick<Notification, "action_url" | "action_url_2">,
): number {
  return n.action_url || n.action_url_2 ? TOAST_WITH_ACTION_MS : TOAST_MS;
}

export interface ToastTimer {
  /** Hold the countdown. It stays held until every reason has resumed. */
  pause: (reason: string) => void;
  resume: (reason: string) => void;
  stop: () => void;
}

/**
 * The toast's one timer, kept out of React so a re-render cannot restart it.
 *
 * The expiry callback sits in a box the caller owns, read when the timer
 * fires: the parent can hand a new function every render and the countdown
 * neither notices nor restarts. Pausing keeps the time already spent, so a
 * toast hovered at 2 s of 6 resumes with 4 s, not 6.
 */
export function startToastTimer(
  durationMs: number,
  onExpire: { current: () => void },
): ToastTimer {
  let remaining = durationMs;
  let startedAt = Date.now();
  let done = false;
  const held = new Set<string>();
  const fire = () => {
    done = true;
    onExpire.current();
  };
  let timer = setTimeout(fire, remaining);
  return {
    pause(reason) {
      if (done) return;
      if (held.size === 0) {
        clearTimeout(timer);
        remaining -= Date.now() - startedAt;
      }
      held.add(reason);
    },
    resume(reason) {
      if (done || !held.delete(reason) || held.size > 0) return;
      startedAt = Date.now();
      timer = setTimeout(fire, Math.max(0, remaining));
    },
    stop() {
      done = true;
      clearTimeout(timer);
    },
  };
}

/**
 * A non-dismissible toast is a notice the admin wants kept: it gets no timer.
 * The close button is still there, so it is never stuck on screen.
 */
export function scheduleToastExpiry(
  n: Pick<Notification, "is_dismissible" | "action_url" | "action_url_2">,
  onExpire: { current: () => void },
): ToastTimer | null {
  return n.is_dismissible ? startToastTimer(toastDuration(n), onExpire) : null;
}

/**
 * The two ways a toast goes away. Running out of time only hides it for this
 * page view; recording a dismissal for 30 days is something a person does, by
 * pressing the X. Recording it on expiry meant anyone who looked away for six
 * seconds never saw the notice again.
 */
export function toastClosers(
  n: Pick<Notification, "cookie_id" | "dismiss_duration_hours">,
  finish: () => void,
) {
  return {
    expire: finish,
    close: () => {
      dismissNotification(n.cookie_id, n.dismiss_duration_hours);
      finish();
    },
  };
}

// Design tokens matching site aesthetic - uses CSS variables for theme consistency
const variantConfig = {
  info: {
    bg: "bg-primary/10",
    border: "border-primary/20",
    iconBg: "bg-primary/15",
    iconColor: "text-primary",
    progressBar: "bg-primary",
    rail: "before:bg-primary",
    icon: Info,
  },
  success: {
    bg: "bg-[hsl(var(--success))]/10",
    border: "border-[hsl(var(--success))]/20",
    iconBg: "bg-[hsl(var(--success))]/15",
    iconColor: "text-[hsl(var(--success))]",
    progressBar: "bg-[hsl(var(--success))]",
    rail: "before:bg-[hsl(var(--success))]",
    icon: CheckCircle2,
  },
  warning: {
    bg: "bg-[hsl(var(--warning))]/10",
    border: "border-[hsl(var(--warning))]/20",
    iconBg: "bg-[hsl(var(--warning))]/15",
    iconColor: "text-[hsl(var(--warning))]",
    progressBar: "bg-[hsl(var(--warning))]",
    rail: "before:bg-[hsl(var(--warning))]",
    icon: AlertTriangle,
  },
  error: {
    bg: "bg-destructive/10",
    border: "border-destructive/20",
    iconBg: "bg-destructive/15",
    iconColor: "text-destructive",
    progressBar: "bg-destructive",
    rail: "before:bg-destructive",
    icon: AlertCircle,
  },
};

// Banner - full width at top of page, matches header style
export function SiteBanner({ notification }: { notification: Notification }) {
  const [dismissed, setDismissed] = useState(() =>
    isNotificationDismissed(notification.cookie_id),
  );
  const t = useTranslations("common");
  const [mounted, setMounted] = useState(false);
  const config = variantConfig[notification.variant];

  // oxlint-disable-next-line react/set-state-in-effect -- flips true once after mount so the entry transition doesn't play on the very first paint (unavailable to know during SSR)
  useEffect(() => setMounted(true), []);

  const handleDismiss = useCallback(() => {
    dismissNotification(
      notification.cookie_id,
      notification.dismiss_duration_hours,
    );
    setDismissed(true);
  }, [notification.cookie_id, notification.dismiss_duration_hours]);

  if (dismissed) return null;

  return (
    <div
      className={cn(
        // Opaque bg-background as the real background, with config.bg (an
        // alpha color) layered on top as its own painted layer -- both
        // layers belong to this fixed banner, so the alpha blends against
        // the opaque layer beneath it, not against whatever page content is
        // scrolling underneath. A single alpha background here would let
        // scrolled content show straight through since this is
        // position:fixed above it.
        "relative border-b bg-background transition-all duration-300",
        config.border,
        mounted ? "opacity-100 translate-y-0" : "opacity-0 -translate-y-2",
      )}
    >
      <div
        className={cn("absolute inset-0 pointer-events-none", config.bg)}
        aria-hidden="true"
      />

      {/* Left accent bar, full-bleed */}
      <div
        className={cn(
          "absolute left-0 top-0 bottom-0 w-1 pointer-events-none",
          config.progressBar,
        )}
        aria-hidden="true"
      />

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex items-start sm:items-center gap-3 sm:gap-4">
        <div
          className={cn(
            "shrink-0 flex items-center justify-center h-8 w-8 rounded-lg",
            config.iconBg,
          )}
        >
          <Megaphone className={cn("h-4 w-4", config.iconColor)} />
        </div>

        {/* Middle block: text stacks above the action buttons on mobile,
            sits inline with them on larger screens. min-w-0 lets the text
            truncate/wrap instead of forcing the row wider than the viewport. */}
        <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 sm:gap-4">
          <div className="flex flex-col sm:flex-row sm:items-baseline gap-x-2 gap-y-0.5 min-w-0">
            {notification.title && (
              <span className="font-semibold text-sm text-foreground shrink-0">
                {notification.title}
              </span>
            )}
            <span className="text-sm text-foreground/80 wrap-break-word sm:truncate">
              {notification.message}
            </span>
          </div>

          {(notification.action_url || notification.action_url_2) && (
            <div className="flex flex-wrap items-center gap-x-4 sm:shrink-0">
              <SiteNoticeLink
                url={notification.action_url}
                label={notification.action_label}
                external={notification.action_external}
                className={cn("-my-1.5 py-1.5 font-semibold", config.iconColor)}
              />
              <SiteNoticeLink
                url={notification.action_url_2}
                label={notification.action_label_2}
                external={notification.action_external_2}
                className="-my-1.5 py-1.5"
              />
            </div>
          )}
        </div>

        {notification.is_dismissible && (
          <button
            onClick={handleDismiss}
            className="shrink-0 flex items-center justify-center h-11 w-11 sm:h-7 sm:w-7 rounded-md text-foreground/60 hover:text-foreground hover:bg-foreground/10 transition-colors"
            aria-label={t("dismissNotification")}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>
    </div>
  );
}

// Modal - centered overlay matching site card/popover styles
export function SiteModal({
  notification,
  onClose,
}: {
  notification: Notification;
  onClose: () => void;
}) {
  const t = useTranslations("common");
  const config = variantConfig[notification.variant];
  const Icon = config.icon;

  const handleClose = useCallback(() => {
    if (notification.is_dismissible) {
      dismissNotification(
        notification.cookie_id,
        notification.dismiss_duration_hours,
      );
    }
    onClose();
  }, [
    notification.cookie_id,
    notification.dismiss_duration_hours,
    notification.is_dismissible,
    onClose,
  ]);

  /* ModalShell brings the role="dialog", aria-modal, focus trap, Escape and
     background inert this overlay used to have none of (SC 2.4.3, 2.4.11,
     4.1.2), and it always renders a close chip.

     That last part is the one deliberate behaviour change. A notification
     published with is_dismissible false used to hide the X and ignore a scrim
     click, but Escape already routed to handleClose so the announcement was
     never actually inescapable: is_dismissible only ever decided whether a
     dismissal cookie gets written, and handleClose still respects it, so a
     non-dismissible notice still comes back on the next load. What changes is
     that a pointer user now has the same way out a keyboard user always had,
     instead of being sealed in front of it (SC 2.1.2).

     `title` is not optional in practice: the admin route that creates a
     notification rejects an empty title or message, so the old branch that
     moved the accessible name onto the message paragraph could not fire and
     is gone. */
  const hasActions = !!(notification.action_url || notification.action_url_2);

  return (
    <ModalShell
      open
      onClose={handleClose}
      title={notification.title}
      icon={
        <Icon
          className={cn("h-4 w-4 shrink-0", config.iconColor)}
          aria-hidden="true"
        />
      }
      size="sm"
      footer={
        hasActions ? (
          <>
            {notification.action_url_2 && (
              <Button size="sm" variant="outline" asChild>
                <a
                  href={safeHref(notification.action_url_2)}
                  target={notification.action_external_2 ? "_blank" : "_self"}
                  rel={
                    notification.action_external_2
                      ? "noopener noreferrer"
                      : undefined
                  }
                  className="flex items-center justify-center gap-1.5"
                >
                  {notification.action_label_2 || t("learnMore")}
                  {notification.action_external_2 && (
                    <ExternalLink className="h-3.5 w-3.5" />
                  )}
                </a>
              </Button>
            )}
            {notification.action_url && (
              <Button size="sm" asChild>
                <a
                  href={safeHref(notification.action_url)}
                  target={notification.action_external ? "_blank" : "_self"}
                  rel={
                    notification.action_external
                      ? "noopener noreferrer"
                      : undefined
                  }
                  className="flex items-center justify-center gap-1.5"
                >
                  {notification.action_label || t("learnMore")}
                  {notification.action_external && (
                    <ExternalLink className="h-3.5 w-3.5" />
                  )}
                </a>
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {/* The message is admin-authored and of arbitrary length. The band it
          sits in is the scroller, so a long announcement no longer pushes the
          action buttons out of reach. */}
      <p className="text-sm text-muted-foreground leading-relaxed whitespace-pre-wrap">
        {notification.message}
      </p>
    </ModalShell>
  );
}

// Toast - compact notification in corner
export function SiteToast({
  notification,
  onDismiss,
}: {
  notification: Notification;
  onDismiss: () => void;
}) {
  const t = useTranslations("common");
  const [dismissed, setDismissed] = useState(() =>
    isNotificationDismissed(notification.cookie_id),
  );
  const [exiting, setExiting] = useState(false);
  const config = variantConfig[notification.variant];
  const Icon = config.icon;

  const finish = useCallback(() => {
    setExiting(true);
    setTimeout(() => {
      setDismissed(true);
      onDismiss();
    }, 150);
  }, [onDismiss]);
  const closers = toastClosers(notification, finish);

  // The timer depends on the notification alone. What it calls sits in a box
  // refreshed after each render, so a parent re-render (which hands this
  // component a new onDismiss every time) never restarts the countdown.
  const expireRef = useRef(closers.expire);
  useEffect(() => {
    expireRef.current = closers.expire;
  });
  const timerRef = useRef<ToastTimer | null>(null);
  const { id, is_dismissible, action_url, action_url_2 } = notification;
  useEffect(() => {
    const timer = scheduleToastExpiry(
      { is_dismissible, action_url, action_url_2 },
      expireRef,
    );
    timerRef.current = timer;
    return () => timer?.stop();
    // Keyed by the id on purpose: a different id is a different toast, and
    // nothing else may restart the countdown.
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (dismissed) return null;

  return (
    <div
      className={cn(
        // The same card the in-app toasts use: a rail in the variant's colour,
        // the icon, the words, a close control and a hairline that shows the
        // time left (components/ui/toast.tsx). It is one card, not a second
        // look for "the other toast".
        "toast-card pointer-events-auto relative grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 overflow-hidden rounded-lg border border-border bg-card py-3 pl-4 pr-3 shadow-lg transition-all duration-150 before:absolute before:bottom-2.5 before:left-0 before:top-2.5 before:w-[3px] before:rounded-r-sm",
        config.rail,
        exiting
          ? "opacity-0 translate-x-4 scale-95"
          : "opacity-100 translate-x-0 scale-100",
      )}
      onMouseEnter={() => timerRef.current?.pause("hover")}
      onMouseLeave={() => timerRef.current?.resume("hover")}
      onFocus={() => timerRef.current?.pause("focus")}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
          timerRef.current?.resume("focus");
        }
      }}
    >
      <Icon
        aria-hidden="true"
        className={cn("mt-px size-5", config.iconColor)}
      />
      <div className="min-w-0">
        {notification.title && (
          <p className="text-sm font-semibold leading-snug text-foreground">
            {notification.title}
          </p>
        )}
        <p
          className={cn(
            "text-sm leading-snug text-muted-foreground whitespace-pre-wrap wrap-break-word",
            notification.title && "mt-0.5",
          )}
        >
          {notification.message}
        </p>
        {(notification.action_url || notification.action_url_2) && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4">
            <SiteNoticeLink
              url={notification.action_url}
              label={notification.action_label}
              external={notification.action_external}
              className="-my-1 py-1"
            />
            <SiteNoticeLink
              url={notification.action_url_2}
              label={notification.action_label_2}
              external={notification.action_external_2}
              className="-my-1 py-1"
            />
          </div>
        )}
      </div>
      {/* Always rendered, for the same reason: a reader must be able to clear
          something covering the corner of the page they are on. */}
      <button
        type="button"
        onClick={closers.close}
        // a11y (SC 2.5.8): 28px on desktop, 36px on a phone, over the 24px
        // floor, with the icon kept at 16px.
        className="-mr-1 -mt-1 inline-flex size-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground max-sm:size-9"
        aria-label={t("dismissToast")}
      >
        <X aria-hidden="true" className="size-4" />
      </button>
      {/* Time left: drawn by CSS and paused by the same hover and focus that
          pause the timer (.toast-countdown in app/globals.css). Only a toast
          that closes itself has one. */}
      {is_dismissible && (
        <div
          className="pointer-events-none absolute inset-x-0 bottom-0 h-0.5"
          aria-hidden="true"
        >
          <div
            className={cn("h-full toast-countdown", config.progressBar)}
            style={
              {
                "--toast-ms": `${toastDuration(notification)}ms`,
              } as React.CSSProperties
            }
          />
        </div>
      )}
    </div>
  );
}

/**
 * One of a notice's two action links, as a text link. The staff text and the
 * link target are the admin's; `safeHref` is what keeps a javascript: URL out.
 */
function SiteNoticeLink({
  url,
  label,
  external,
  className,
}: {
  url?: string | null;
  label?: string | null;
  external?: boolean;
  className?: string;
}) {
  const t = useTranslations("common");
  if (!url) return null;
  return (
    <a
      href={safeHref(url)}
      target={external ? "_blank" : "_self"}
      rel={external ? "noopener noreferrer" : undefined}
      className={cn(
        "inline-flex items-center gap-1 rounded-sm text-sm font-medium text-primary underline-offset-2 hover:underline",
        className,
      )}
    >
      {label || t("learnMore")}
      {external && <ExternalLink aria-hidden="true" className="size-3" />}
    </a>
  );
}

// Main component that renders all active notifications
export function SiteNotifications({
  notifications,
}: {
  notifications: Notification[];
}) {
  const [activeModal, setActiveModal] = useState<Notification | null>(null);
  const [toastQueue, setToastQueue] = useState<Notification[]>([]);
  const pathname = usePathname();

  // Filter out dismissed notifications, anything whose page filter doesn't
  // match the current route, and separate by type.
  const onThisPage = notifications.filter(
    (n) =>
      matchesPathPattern(pathname, n.path_pattern) &&
      !isNotificationDismissed(n.cookie_id),
  );
  const banners = onThisPage.filter((n) => n.type === "banner");
  const modals = onThisPage.filter((n) => n.type === "modal");
  // A toast that timed out wrote no dismissal cookie, so without this set it
  // would be seeded straight back into the empty queue. It lasts for this page
  // view and returns on the next load, which is the point of not recording it.
  const [goneToasts, setGoneToasts] = useState<ReadonlySet<number>>(new Set());
  const toasts = onThisPage.filter(
    (n) => n.type === "toast" && !goneToasts.has(n.id),
  );

  // The scanner app header (components/scanner/header.tsx) is
  // `position: fixed`, so it always paints at viewport top regardless of
  // where a banner sits in the DOM -- a banner in normal flow would render
  // right behind it. Publish the banner stack's real height as a CSS
  // variable so the fixed header (and its layout spacer) can offset below
  // it instead of covering it. Sticky headers (landing, docs) don't need
  // this: they already sit after the banner in document flow.
  const bannerStackRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = bannerStackRef.current;
    const root = document.documentElement;
    if (!el || banners.length === 0) {
      root.style.setProperty("--vr-banner-h", "0px");
      return;
    }
    const observer = new ResizeObserver(([entry]) => {
      root.style.setProperty(
        "--vr-banner-h",
        `${entry.borderBoxSize[0]?.blockSize ?? entry.contentRect.height}px`,
      );
    });
    observer.observe(el);
    return () => {
      observer.disconnect();
      root.style.setProperty("--vr-banner-h", "0px");
    };
  }, [banners.length]);

  /**
   * Which modals this page view has already shown.
   *
   * The effect below used to ask only whether a modal was in `modals`, and
   * `modals` is rebuilt every render from the dismissal cookie. A
   * notification published with is_dismissible false writes no cookie, so
   * closing one set activeModal to null and the effect put the same modal
   * straight back on the next render. Every exit routes through handleClose,
   * the close chip, Escape and the scrim alike, so the reader was sealed in
   * front of it on every route in the app: SiteNotificationsWrapper mounts in
   * the root layout, and is_dismissible is a live admin toggle.
   *
   * The comment on SiteModal describes the intended behaviour, that a
   * non-dismissible notice returns on the next load. A ref is what makes that
   * true: it lasts for this page view and dies with a reload, so the notice
   * is seen again on the next visit without being unclosable on this one.
   */
  const shownModals = React.useRef<Set<number>>(new Set());

  useEffect(() => {
    if (activeModal) return;
    const next = modals.find((m) => !shownModals.current.has(m.id));
    if (!next) return;
    shownModals.current.add(next.id);
    // Derives which modal to show from the modals prop. Self-limiting: each
    // modal is shown at most once per page view.
    setActiveModal(next);
  }, [modals, activeModal]);

  // Initialize toast queue
  useEffect(() => {
    if (toasts.length > 0 && toastQueue.length === 0) {
      // oxlint-disable-next-line react/set-state-in-effect -- seeds the toast queue from the toasts prop; self-limiting, only fires while the queue is empty
      setToastQueue(toasts);
    }
  }, [toasts, toastQueue.length]);

  usePublishToastPresence(toastQueue.length > 0);

  const removeToast = useCallback(
    (id: number) => {
      setGoneToasts((prev) => new Set(prev).add(id));
      setToastQueue((prev) => prev.filter((t) => t.id !== id));
    },
    [setGoneToasts],
  );

  return (
    <>
      {/* Render all active banners - each has independent dismiss state.
          Fixed + above the app header's z-50 so it's never hidden behind
          it; see the --vr-banner-h effect above. Offset below
          --vr-imp-banner-h (components/admin/impersonation-banner.tsx) so
          the two banner systems stack instead of painting on top of each
          other when both happen to be active at once. */}
      {banners.length > 0 && (
        <div
          ref={bannerStackRef}
          data-vr-banner-stack=""
          className="fixed left-0 right-0 z-60"
          style={{ top: "var(--vr-imp-banner-h, 0px)" }}
        >
          {banners.map((notification) => (
            <SiteBanner key={notification.id} notification={notification} />
          ))}
        </div>
      )}

      {/* Render one modal at a time */}
      {activeModal && (
        <SiteModal
          notification={activeModal}
          onClose={() => {
            // Find next modal to show
            const nextModal = modals.find(
              (m) =>
                m.id !== activeModal.id &&
                !isNotificationDismissed(m.cookie_id),
            );
            setActiveModal(nextModal || null);
          }}
        />
      )}

      {/* Toast container - bottom right. bottom offsets by --vr-cookie-h
          (components/shared/cookie-notice.tsx) because that bar is z-60 and
          mounted after this one, so at a flat bottom-4 a toast landed behind
          it on a first visit, which is exactly when a toast is most likely. */}
      {/* Always mounted, and a polite live region: these toasts dismiss
          themselves after six seconds and had no role, so a screen reader
          never heard one. A region inserted together with its first toast is
          not reliably announced, which is why it does not wait for one. */}
      <div
        aria-live="polite"
        aria-relevant="additions"
        data-rides-launcher=""
        // Placed from lib/ui/overlay-offsets.ts, the same numbers the in-app
        // toasts use: in the Ask AI launcher's place, wherever it is now (above
        // the tab bar on a phone), and above the cookie bar (--vr-cookie-h).
        style={
          {
            "--vr-toast-bottom-phone": `calc(var(${LAUNCHER_BOTTOM_PHONE_VAR}, calc(var(--vr-tab-bar-h, 0px) + ${metrics.launcherPhoneGap}px + env(safe-area-inset-bottom, 0px) + var(--vr-cookie-h, 0px))) + var(${LAUNCHER_CLEAR_VAR}, 0px))`,
            "--vr-toast-bottom-desktop": `calc(var(${LAUNCHER_BOTTOM_VAR}, calc(${metrics.launcherInset}px + var(--vr-cookie-right-h, 0px))) + var(${LAUNCHER_CLEAR_VAR}, 0px))`,
            "--vr-toast-right": `${metrics.right}px`,
            "--vr-toast-side": `${metrics.side}px`,
            "--vr-toast-width": `${metrics.width}px`,
          } as React.CSSProperties
        }
        className="pointer-events-none fixed z-50 flex max-h-[60dvh] flex-col gap-2 inset-x-(--vr-toast-side) bottom-(--vr-toast-bottom-phone) sm:inset-x-auto sm:right-(--vr-toast-right) sm:bottom-(--vr-toast-bottom-desktop) sm:w-(--vr-toast-width) transition-[bottom] duration-300"
      >
        {toastQueue.slice(0, 3).map((notification) => (
          <SiteToast
            key={notification.id}
            notification={notification}
            onDismiss={() => removeToast(notification.id)}
          />
        ))}
      </div>
    </>
  );
}

// Wrapper component that fetches notifications and renders them
export function SiteNotificationsWrapper({
  initial = [],
}: {
  /** What the root layout loaded for this request, so banners are in the first paint. */
  initial?: Notification[];
}) {
  const [notifications, setNotifications] = useState<Notification[]>(initial);
  const { me } = useAuth();
  const isStaff =
    me?.role && (STAFF_ROLE_VALUES as readonly string[]).includes(me.role);

  useEffect(() => {
    const fetchNotifications = async () => {
      try {
        // Audience targeting ("Logged In Only" / "Guests Only" / "Staff
        // Only") is decided by the server from the session cookie. It ignores
        // these two params, because trusting them let any caller ask for
        // staff-only notices. They are the shared fetcher's cache key: a
        // sign-in or sign-out must refetch rather than reuse the other
        // audience's answer.
        //
        // This wrapper and the notification bell are both mounted in the root
        // layout and both want this one payload, so they went out as two
        // identical requests on every page view, for anonymous visitors on the
        // marketing pages too. One request now, filtered twice.
        const allNotifs = await fetchActiveNotifications<Notification>(
          !!me?.userId,
          !!isStaff,
        );
        // Filter to only banner, modal, toast types (bell is handled by NotificationCenter)
        setNotifications(
          allNotifs.filter(
            (n) =>
              n.type === "banner" || n.type === "modal" || n.type === "toast",
          ),
        );
      } catch {
        // Silent fail
      }
    };

    fetchNotifications();
  }, [me?.userId, isStaff]);

  if (notifications.length === 0) return null;

  return <SiteNotifications notifications={notifications} />;
}
