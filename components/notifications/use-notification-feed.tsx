"use client";

import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/providers/auth-provider";
import { fetchActiveNotifications } from "@/components/shared/active-notifications";
import { SignInLink, signInHrefOf } from "@/components/shared/sign-in-link";
import { useToast } from "@/components/ui/use-toast";
import { apiDelete, apiGet, apiPatch, apiPost } from "@/lib/api/client";
import {
  API,
  APP_VERSION,
  ROUTES,
  STAFF_ROLES,
  VERSION_COOKIE_NAME,
} from "@/lib/config/client-constants";
import { useQuerySeededState } from "@/lib/ui/url-state";
import { useClientConfig } from "@/lib/hooks/use-client-config";
import { useVisibleInterval } from "@/lib/hooks/use-visible-interval";
import { matchesPathPattern } from "@/lib/notifications/match-path";
import {
  broadcastItem,
  getCookie,
  setCookie,
  userItem,
  versionItem,
  type BroadcastNotification,
  type FeedItem,
  type Translate,
  type UserNotification,
} from "@/components/notifications/notification-model";

const STAFF_ROLE_VALUES: readonly string[] = Object.values(STAFF_ROLES);

/** One tab's own mutations tell the other surfaces (the bell, the page). */
const FEED_CHANGED_EVENT = "vr:notifications-changed";

const dismissedCookie = (cookieId: string) => `dismissed_${cookieId}`;

/**
 * The last answer of each fetch. The header is part of every page, so the bell
 * mounts again on each navigation: starting empty, it counted 1, 3, 5 on every
 * page as the pieces came in. It starts from here instead, and the fetch only
 * replaces what changed. Written from fetches alone, which run in the browser,
 * so on the server it is always empty and never shared between visitors.
 */
let lastFeed: {
  userId: number | string | undefined;
  broadcasts?: BroadcastNotification[];
  userRows?: UserNotification[];
} = { userId: undefined };

function remember(
  userId: number | string | undefined,
  part: Pick<typeof lastFeed, "broadcasts" | "userRows">,
) {
  lastFeed = {
    ...(lastFeed.userId === userId ? lastFeed : { userId }),
    ...part,
  };
}

interface FeedOptions {
  /** Poll for new notifications. Only the bell does: it is mounted everywhere. */
  poll?: boolean;
  /**
   * The route the bell is on, so a notice staff aimed at one page only shows
   * there. The page lists everything and passes nothing.
   */
  pathname?: string;
}

/**
 * The bell's data and the Notifications page's data: one fetch, one set of
 * actions, so what is read on one is read on the other.
 *
 * "Read" is the user's own move: following a row's link, Mark all read, or an
 * invite answered. The server keeps unread rows only (GET /notifications), so a
 * row read in this visit stays listed, dimmed, until the page is left; a staff
 * notice or the version notice is read when its dismissal cookie is set, which
 * is also what the bell has always used to hide it.
 */
export function useNotificationFeed({
  poll = false,
  pathname,
}: FeedOptions = {}) {
  const { me, isLoading: authLoading } = useAuth();
  const { toast } = useToast();
  const t = useTranslations("notifications") as Translate;
  const clientConfig = useClientConfig();
  const userId = me?.userId;
  // Read out once rather than as `me?.role` inside the callbacks: the React
  // Compiler infers the whole `me` object as the dependency otherwise and
  // skips optimizing the component.
  const role = me?.role;
  const isStaff = !!role && STAFF_ROLE_VALUES.includes(role);
  // Tells this hook's own announcements from another surface's.
  const instanceId = useId();

  // useQuerySeededState applies the remembered value before the first paint
  // without a hydration mismatch; nothing here comes from the query string.
  const last = () => (lastFeed.userId === userId ? lastFeed : undefined);
  const [broadcasts, setBroadcasts] = useQuerySeededState<
    BroadcastNotification[]
  >(() => last()?.broadcasts ?? [], []);
  const [userRows, setUserRows] = useQuerySeededState<UserNotification[]>(
    () => last()?.userRows ?? [],
    [],
  );
  const [loading, setLoading] = useQuerySeededState(
    () => !last()?.broadcasts,
    true,
  );
  const [rowsLoading, setRowsLoading] = useQuerySeededState(
    () => !last()?.userRows,
    true,
  );
  // One flag per fetch: they resolve in either order, and a shared flag let a
  // good poll clear the failure of the invite load that had already failed.
  const [broadcastError, setBroadcastError] = useState(false);
  const [inviteError, setInviteError] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [showVersion] = useQuerySeededState(
    () => getCookie(VERSION_COOKIE_NAME) !== APP_VERSION,
    false,
  );
  /** Keys read or answered during this visit, kept listed as read. */
  const [readKeys, setReadKeys] = useState<ReadonlySet<string>>(new Set());
  /** Keys the user removed with the X. */
  const [removedKeys, setRemovedKeys] = useState<ReadonlySet<string>>(
    new Set(),
  );
  /** An accepted invite turns into its result, keyed by the row. */
  const [accepted, setAccepted] = useState<ReadonlySet<string>>(new Set());
  const [actingKey, setActingKey] = useState<string | null>(null);
  /** Staff notices whose dismissal cookie is set, read from the cookies. */
  const [dismissedCookies, setDismissedCookies] = useState<ReadonlySet<string>>(
    new Set(),
  );
  const userReq = useRef(0);

  const fetchBroadcasts = useCallback(
    async (force = false) => {
      try {
        const data = await fetchActiveNotifications<BroadcastNotification>(
          !!userId,
          isStaff,
          force,
        );
        // Only "bell" notices belong in the bell. The route filter is applied
        // below, at render time, so it stays current as the user navigates.
        const bell = data.filter((n) => n.type === "bell");
        remember(userId, { broadcasts: bell });
        setBroadcasts(bell);
        setBroadcastError(false);
      } catch (err) {
        console.error("Failed to fetch notifications:", err);
        setBroadcastError(true);
      } finally {
        setLoading(false);
      }
    },
    [userId, isStaff, setBroadcasts, setLoading],
  );

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-mount: setState runs only in fetchBroadcasts' async continuation
    void fetchBroadcasts();
  }, [fetchBroadcasts, reloadKey]);

  // Guards a logout (or account switch) landing mid-flight: the reset branch
  // below bumps the ticket, so a response for the previous identity can no
  // longer repopulate the list after it has been cleared.
  const fetchUserRows = useCallback(async () => {
    if (!userId) return;
    const reqId = ++userReq.current;
    try {
      const data = await apiGet<{ notifications: UserNotification[] }>(
        API.NOTIFICATIONS,
      );
      if (reqId !== userReq.current) return;
      remember(userId, { userRows: data.notifications });
      setUserRows(data.notifications);
      setInviteError(false);
    } catch (err) {
      console.error("Failed to fetch user notifications:", err);
      // Team invites arrive on this endpoint, so a failure here is the one
      // that most needs saying out loud rather than showing an empty list.
      if (reqId === userReq.current) setInviteError(true);
    } finally {
      if (reqId === userReq.current) setRowsLoading(false);
    }
  }, [userId, setUserRows, setRowsLoading]);

  useEffect(() => {
    if (!userId) {
      userReq.current++;
      // oxlint-disable-next-line react/set-state-in-effect -- resets the rows when the identity changes to logged-out
      setUserRows([]);
      // oxlint-disable-next-line react/set-state-in-effect -- same identity-change reset: a signed-out user has no invite request to have failed
      setInviteError(false);
      return;
    }
    void fetchUserRows();
  }, [userId, fetchUserRows, reloadKey, setUserRows]);

  // A row read, answered or removed here must not count again on the next page
  // until its fetch lands.
  useEffect(() => {
    if (lastFeed.userId !== userId || !lastFeed.userRows) return;
    lastFeed.userRows = lastFeed.userRows.filter((n) => {
      const key = `user-${n.id}`;
      return !readKeys.has(key) && !removedKeys.has(key) && !accepted.has(key);
    });
  }, [userId, userRows, readKeys, removedKeys, accepted]);

  // Stops while the tab is hidden and refreshes once on the way back in.
  useVisibleInterval(
    () => void fetchBroadcasts(true),
    poll ? clientConfig.notificationPollIntervalMs : null,
  );
  useVisibleInterval(
    () => void fetchUserRows(),
    poll && userId ? clientConfig.notificationPollIntervalMs : null,
  );

  const announce = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent(FEED_CHANGED_EVENT, { detail: instanceId }),
    );
  }, [instanceId]);

  useEffect(() => {
    const onChanged = (e: Event) => {
      if ((e as CustomEvent).detail !== instanceId) {
        setReloadKey((k) => k + 1);
      }
    };
    window.addEventListener(FEED_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(FEED_CHANGED_EVENT, onChanged);
  }, [instanceId]);

  // The bell has always hidden a notice once its cookie is set, and a cookie
  // is not state, so the set of them is read here whenever the notices
  // arrive, including after another surface announced a change.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- reads cookies (unavailable during SSR) whenever the notices arrive
    setDismissedCookies(
      new Set(
        broadcasts
          .filter((n) => getCookie(dismissedCookie(n.cookie_id)) === "1")
          .map((n) => n.cookie_id),
      ),
    );
  }, [broadcasts]);

  const items: FeedItem[] = useMemo(() => {
    const out: FeedItem[] = [];
    for (const n of userRows) {
      const item = userItem(n, t);
      if (accepted.has(item.key)) {
        out.push({
          ...item,
          title: t("joined.title"),
          message: t("joined.message"),
          kind: t("kind.team"),
          actions: [
            { label: t("joined.open"), href: ROUTES.TEAMS, external: false },
          ],
          invite: null,
        });
      } else out.push(item);
    }
    if (showVersion) out.push(versionItem(t));
    for (const n of broadcasts) {
      if (
        pathname !== undefined &&
        !matchesPathPattern(pathname, n.path_pattern)
      )
        continue;
      const item = broadcastItem(n, t);
      // Read the cookie here too: the effect above lands a render after the
      // notices, and in that render a dismissed notice flashed an unread 1.
      // Notices only arrive from a client fetch, so document exists here.
      const dismissed =
        dismissedCookies.has(n.cookie_id) ||
        getCookie(dismissedCookie(n.cookie_id)) === "1";
      // Under a route filter (the bell) a dismissed notice is gone, as it has
      // always been; on the page it is listed again as read.
      if (dismissed && pathname !== undefined) continue;
      out.push({ ...item, read: dismissed });
    }
    return out
      .filter((i) => !removedKeys.has(i.key))
      .map((i) => (readKeys.has(i.key) ? { ...i, read: true } : i));
  }, [
    userRows,
    broadcasts,
    showVersion,
    accepted,
    readKeys,
    removedKeys,
    pathname,
    dismissedCookies,
    t,
  ]);

  // One number, once every part of it is in, rather than counting up to it.
  const counting = loading || (!!userId && rowsLoading);
  const unreadCount = counting ? 0 : items.filter((i) => !i.read).length;
  const loadError = broadcastError || inviteError;

  const rowOf = useCallback(
    (key: string) => items.find((i) => i.key === key),
    [items],
  );

  const fail = useCallback(
    (title: string, description: string) =>
      toast({ variant: "error", title, description }),
    [toast],
  );

  const addTo = useCallback(
    (
      set: (fn: (prev: ReadonlySet<string>) => ReadonlySet<string>) => void,
      key: string,
    ) => set((prev) => new Set(prev).add(key)),
    [],
  );

  // A staff notice and the version notice are read by writing their cookie;
  // the per-user inbox is read on the server.
  const writeLocalRead = useCallback(
    (item: FeedItem) => {
      if (item.source === "version") {
        setCookie(
          VERSION_COOKIE_NAME,
          APP_VERSION,
          clientConfig.versionCookieMaxAgeSeconds,
        );
      } else if (item.source === "broadcast" && item.dismissible) {
        const cookieId = broadcasts.find(
          (b) => `broadcast-${b.id}` === item.key,
        );
        if (cookieId) {
          const hours = cookieId.dismiss_duration_hours;
          setCookie(
            dismissedCookie(cookieId.cookie_id),
            "1",
            hours
              ? hours * 60 * 60
              : clientConfig.notificationDefaultDismissMaxAgeSeconds,
          );
          setDismissedCookies((prev) => new Set(prev).add(cookieId.cookie_id));
        }
      }
    },
    [broadcasts, clientConfig],
  );

  const markRead = useCallback(
    async (key: string) => {
      const item = rowOf(key);
      if (!item || item.read) return;
      addTo(setReadKeys, key);
      if (item.source !== "user") {
        writeLocalRead(item);
        announce();
        return;
      }
      try {
        // keepalive: a followed link navigates the page away, which would
        // otherwise cancel this request and leave the row unread.
        await apiPatch(
          API.NOTIFICATIONS,
          { id: Number(key.replace("user-", "")) },
          { keepalive: true },
        );
        announce();
      } catch {
        setReadKeys((prev) => {
          const next = new Set(prev);
          next.delete(key);
          return next;
        });
        fail(t("toast.markReadFailedTitle"), t("toast.markReadFailedBody"));
      }
    },
    [rowOf, addTo, writeLocalRead, announce, fail, t],
  );

  const markAllRead = useCallback(async () => {
    const unread = items.filter((i) => !i.read);
    if (unread.length === 0) return;
    const hasUser = unread.some((i) => i.source === "user");
    try {
      if (hasUser) await apiPatch(API.NOTIFICATIONS, { markAllRead: true });
    } catch {
      fail(t("toast.markAllFailedTitle"), t("toast.markAllFailedBody"));
      return;
    }
    for (const i of unread) if (i.source !== "user") writeLocalRead(i);
    setReadKeys((prev) => new Set([...prev, ...unread.map((i) => i.key)]));
    announce();
  }, [items, writeLocalRead, announce, fail, t]);

  /** The X: the row leaves, and is read on the server on its way out. */
  const dismiss = useCallback(
    async (key: string): Promise<boolean> => {
      const item = rowOf(key);
      if (!item) return false;
      if (item.source !== "user") {
        if (item.source === "version" || item.dismissible) writeLocalRead(item);
        addTo(setRemovedKeys, key);
        announce();
        return true;
      }
      setActingKey(key);
      try {
        await apiPatch(API.NOTIFICATIONS, {
          id: Number(key.replace("user-", "")),
        });
        addTo(setRemovedKeys, key);
        announce();
        return true;
      } catch {
        fail(t("toast.dismissFailedTitle"), t("toast.dismissFailedBody"));
        return false;
      } finally {
        setActingKey(null);
      }
    },
    [rowOf, writeLocalRead, addTo, announce, fail, t],
  );

  // Accept goes by the invite's id, not the emailed link's token: the token is
  // never stored after the invite is created, and the route still requires the
  // invitee's email to match, so a notification only lets its recipient act.
  const acceptInvite = useCallback(
    async (key: string) => {
      const item = rowOf(key);
      if (!item?.invite) return;
      setActingKey(key);
      try {
        await apiPost(API.TEAMS_ACCEPT_INVITE, {
          inviteId: item.invite.inviteId,
        });
        addTo(setAccepted, key);
        announce();
      } catch (err) {
        toast({
          variant: "error",
          title: t("toast.joinFailedTitle"),
          description: (
            <>
              {t("toast.joinFailedBody")}
              <SignInLink href={signInHrefOf(err)} />
            </>
          ),
        });
      } finally {
        setActingKey(null);
      }
    },
    [rowOf, addTo, announce, toast, t],
  );

  /** Throws on failure, so a confirm dialog around it stays open with why. */
  const declineInvite = useCallback(
    async (key: string) => {
      const item = rowOf(key);
      if (!item?.invite) return;
      await apiDelete(API.TEAMS_INVITATIONS, {
        inviteId: item.invite.inviteId,
      });
      // The invite is gone; clear its inbox row too. The inbox heals itself on
      // the next load if this misses, so a failure here is not worth a dialog.
      await apiPatch(API.NOTIFICATIONS, {
        id: item.invite.notificationId,
      }).catch(() => undefined);
      addTo(setRemovedKeys, key);
      announce();
    },
    [rowOf, addTo, announce],
  );

  return {
    items,
    unreadCount,
    loading,
    /** Either fetch still out: a list shown before both landed grew rows at
     *  its top and pushed the ones already on screen down. */
    pending: counting || authLoading,
    loadError,
    actingKey,
    reload: () => setReloadKey((k) => k + 1),
    markRead,
    markAllRead,
    dismiss,
    acceptInvite,
    declineInvite,
  };
}
