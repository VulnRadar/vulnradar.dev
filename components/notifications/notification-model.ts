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
  /** The group it belongs to, as a word: Team, Support, Watch, Product. */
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
  team_invite: "Team",
  support_reply: "Support",
  domain_reverify_failed: "Domains",
  cert_expiry: "Watch",
};

export function userItem(n: UserNotification): FeedItem {
  const href = n.action_url ? safeHref(n.action_url) : null;
  return {
    key: `user-${n.id}`,
    source: "user",
    title: n.title,
    message: n.message,
    kind: USER_KIND[n.type] ?? "Account",
    createdAt: n.created_at,
    read: false,
    tone: n.type === "domain_reverify_failed" ? "warning" : "info",
    actions:
      n.type !== "team_invite" && href
        ? [{ label: n.action_label || "View", href, external: false }]
        : [],
    invite:
      n.type === "team_invite" && n.related_id
        ? { notificationId: n.id, inviteId: n.related_id }
        : null,
    dismissible: true,
  };
}

export function broadcastItem(n: BroadcastNotification): FeedItem {
  const actions: FeedAction[] = [];
  if (n.action_url) {
    actions.push({
      label: n.action_label || "View",
      href: safeHref(n.action_url),
      external: n.action_external,
    });
  }
  if (n.action_url_2) {
    actions.push({
      label: n.action_label_2 || "View",
      href: safeHref(n.action_url_2),
      external: n.action_external_2,
    });
  }
  return {
    key: `broadcast-${n.id}`,
    source: "broadcast",
    title: n.title,
    message: n.message,
    kind: "Staff notice",
    createdAt: null,
    read: false,
    tone: n.variant,
    actions,
    invite: null,
    dismissible: n.is_dismissible,
  };
}

export function versionItem(): FeedItem {
  return {
    key: "version",
    source: "version",
    title: `${APP_NAME} v${APP_VERSION} Released`,
    message: "New features, improvements, and bug fixes are available.",
    kind: "Product",
    createdAt: null,
    read: false,
    tone: "info",
    actions: [
      { label: "View Changelog", href: ROUTES.CHANGELOG, external: false },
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

/** The line under the page title: how many are unread, in words. */
export function unreadSummary(unread: number, total: number): string {
  if (total === 0) return "You have no notifications.";
  if (unread === 0) return "Nothing unread.";
  return `${unread} unread.`;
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
