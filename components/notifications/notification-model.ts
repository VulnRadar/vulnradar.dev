import { safeHref } from "@/lib/ui/utils";
import { APP_NAME, APP_VERSION, ROUTES } from "@/lib/config/client-constants";

/**
 * What the bell and the Notifications page both show, as one shape.
 *
 * Three different things are listed together: a per-user inbox row (a team
 * invite, a ticket reply, a certificate warning), a staff-authored broadcast
 * for the bell, and the "new version" notice that is a cookie rather than a
 * row. They arrive from different places and are dismissed in different ways
 * (a PATCH, a per-notice cookie, the version cookie), so the feed turns each
 * into a FeedItem once and the two surfaces only ever draw FeedItems.
 */

/**
 * The `notifications` translator, as far as this file needs it. next-intl's own
 * type is keyed to the catalog; the keys here are built (a row's stored key
 * plus ".title"), so the call sites cast to this.
 */
export interface Translate {
  (key: string, values?: Record<string, string | number>): string;
  has(key: string): boolean;
}

/** A per-user notification row, as GET /notifications returns it. */
export interface UserNotification {
  id: number;
  type: string;
  title: string;
  message: string;
  action_label: string | null;
  action_url: string | null;
  related_type: string | null;
  related_id: number | null;
  /** A catalog entry in `notifications`; null on a row from before 4.0. */
  message_key?: string | null;
  message_params?: Record<string, string | number> | null;
  created_at: string;
}

/** A staff broadcast for the bell, as GET /notifications/active returns it. */
export interface BroadcastNotification {
  id: number;
  cookie_id: string;
  title: string;
  message: string;
  type: "bell" | "banner" | "modal" | "toast";
  variant: "info" | "success" | "warning" | "error";
  audience: string;
  path_pattern: string | null;
  is_dismissible: boolean;
  dismiss_duration_hours: number | null;
  action_label: string | null;
  action_url: string | null;
  action_external: boolean;
  action_label_2: string | null;
  action_url_2: string | null;
  action_external_2: boolean;
  priority: number;
}

export interface FeedAction {
  label: string;
  href: string;
  external: boolean;
}

export type FeedTone = "info" | "success" | "warning" | "error";

export interface FeedItem {
  /** Stable across polls: "user-12", "broadcast-3", "version". */
  key: string;
  source: "user" | "broadcast" | "version";
  title: string;
  message: string;
  /** The group it belongs to, as a word in the reader's language: Team, Support, Watch, Product. */
  kind: string;
  /** ISO time, when the source has one (staff broadcasts do not). */
  createdAt: string | null;
  read: boolean;
  tone: FeedTone;
  actions: FeedAction[];
  /** Set on a team invite: accept and decline work on these ids. */
  invite: { notificationId: number; inviteId: number } | null;
  /** The broadcast's own opt-out: a notice staff made undismissible stays. */
  dismissible: boolean;
}

const USER_KIND: Record<string, string> = {
  team_invite: "team",
  support_reply: "support",
  domain_reverify_failed: "domains",
  cert_expiry: "watch",
};

/**
 * The entries a creator may name in message_key. A stored key outside this
 * list shows the English the row was written with, so a row can never point
 * the bell at some other part of the notifications catalog.
 */
const KEYED_ENTRIES: Record<
  string,
  { title: string; message: string; action?: string }
> = {
  teamInvite: { title: "teamInvite.title", message: "teamInvite.message" },
  supportReply: {
    title: "supportReply.title",
    message: "supportReply.message",
    action: "supportReply.action",
  },
  domainReverifyFailed: {
    title: "domainReverifyFailed.title",
    message: "domainReverifyFailed.message",
    action: "domainReverifyFailed.action",
  },
  referralEarned: {
    title: "referralEarned.title",
    message: "referralEarned.message",
    action: "referralEarned.action",
  },
  referralReversed: {
    title: "referralReversed.title",
    message: "referralReversed.message",
    action: "referralReversed.action",
  },
  trialEnding: {
    title: "trialEnding.title",
    message: "trialEnding.message",
    action: "trialEnding.action",
  },
  accountChange: {
    title: "accountChange.title",
    message: "accountChange.message",
    action: "accountChange.action",
  },
};

/**
 * The words of a row. A row written with a key is rendered from the catalog in
 * the reader's language; one without (written before 4.0), or whose key a later
 * catalog no longer has, shows the English it was stored with.
 */
function userWords(n: UserNotification, t: Translate) {
  const entry =
    n.message_key && Object.hasOwn(KEYED_ENTRIES, n.message_key)
      ? KEYED_ENTRIES[n.message_key]
      : null;
  if (!entry || !t.has(entry.title) || !t.has(entry.message)) {
    return {
      title: n.title,
      message: n.message,
      actionLabel: n.action_label || t("view"),
    };
  }
  const values = { app: APP_NAME, ...n.message_params };
  return {
    title: t(entry.title, values),
    message: t(entry.message, values),
    actionLabel:
      entry.action && t.has(entry.action)
        ? t(entry.action)
        : n.action_label || t("view"),
  };
}

export function userItem(n: UserNotification, t: Translate): FeedItem {
  const href = n.action_url ? safeHref(n.action_url) : null;
  const words = userWords(n, t);
  return {
    key: `user-${n.id}`,
    source: "user",
    title: words.title,
    message: words.message,
    kind: t(`kind.${USER_KIND[n.type] ?? "account"}`),
    createdAt: n.created_at,
    read: false,
    tone: n.type === "domain_reverify_failed" ? "warning" : "info",
    actions:
      n.type !== "team_invite" && href
        ? [{ label: words.actionLabel, href, external: false }]
        : [],
    invite:
      n.type === "team_invite" && n.related_id
        ? { notificationId: n.id, inviteId: n.related_id }
        : null,
    dismissible: true,
  };
}

export function broadcastItem(
  n: BroadcastNotification,
  t: Translate,
): FeedItem {
  const actions: FeedAction[] = [];
  if (n.action_url) {
    actions.push({
      label: n.action_label || t("view"),
      href: safeHref(n.action_url),
      external: n.action_external,
    });
  }
  if (n.action_url_2) {
    actions.push({
      label: n.action_label_2 || t("view"),
      href: safeHref(n.action_url_2),
      external: n.action_external_2,
    });
  }
  return {
    key: `broadcast-${n.id}`,
    source: "broadcast",
    title: n.title,
    message: n.message,
    kind: t("kind.staff"),
    createdAt: null,
    read: false,
    tone: n.variant,
    actions,
    invite: null,
    dismissible: n.is_dismissible,
  };
}

export function versionItem(t: Translate): FeedItem {
  return {
    key: "version",
    source: "version",
    title: t("version.title", { app: APP_NAME, version: APP_VERSION }),
    message: t("version.message"),
    kind: t("kind.product"),
    createdAt: null,
    read: false,
    tone: "info",
    actions: [
      { label: t("version.action"), href: ROUTES.CHANGELOG, external: false },
    ],
    invite: null,
    dismissible: true,
  };
}

/** Unread rows first, each group in the order the feed built them. */
export function groupFeed(items: readonly FeedItem[]): {
  unread: FeedItem[];
  earlier: FeedItem[];
} {
  return {
    unread: items.filter((i) => !i.read),
    earlier: items.filter((i) => i.read),
  };
}

/** The first `visible` rows of a group, and how many are held back. */
export function windowRows<T>(
  rows: readonly T[],
  visible: number,
): { shown: T[]; hidden: number } {
  return {
    shown: rows.slice(0, visible),
    hidden: Math.max(0, rows.length - visible),
  };
}

/** How many rows "Load more" reveals at a time. */
export const LOAD_MORE_STEP = 25;

// Cookies: the feed keeps its own dismissals the way the bell always did.

export function getCookie(name: string): string | undefined {
  if (typeof document === "undefined") return undefined;
  const cookies = document.cookie.split("; ");
  return cookies.find((c) => c.startsWith(`${name}=`))?.split("=")[1];
}

export function setCookie(name: string, value: string, maxAgeSeconds: number) {
  document.cookie = `${name}=${value}; path=/; max-age=${maxAgeSeconds}; SameSite=Lax`;
}
