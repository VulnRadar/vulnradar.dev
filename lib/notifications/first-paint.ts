import { cookies } from "next/headers";
import { getSession } from "@/lib/auth";
import { APP_VERSION, VERSION_COOKIE_NAME } from "@/lib/config/constants";
import { loadActiveNotifications } from "@/lib/notifications/active-notifications";
import {
  listUnreadUserNotifications,
  type UserNotificationRow,
} from "@/lib/notifications/user-notifications";
import type { BroadcastNotification } from "@/components/notifications/notification-model";

/** What the Notifications page is about to list, for its loading picture. */
export interface NotificationShape {
  rows: UserNotificationRow[];
  /** `read`: this browser holds the notice's dismissal cookie. */
  broadcasts: (BroadcastNotification & { read: boolean })[];
  showVersion: boolean;
}

export async function loadNotificationShape(): Promise<NotificationShape | null> {
  const session = await getSession();
  if (!session) return null;
  const [rows, active, jar] = await Promise.all([
    listUnreadUserNotifications(session.userId),
    loadActiveNotifications() as Promise<BroadcastNotification[]>,
    cookies(),
  ]);
  return {
    rows,
    broadcasts: active
      .filter((n) => n.type === "bell")
      .map((n) => ({
        ...n,
        read: jar.get(`dismissed_${n.cookie_id}`)?.value === "1",
      })),
    showVersion: jar.get(VERSION_COOKIE_NAME)?.value !== APP_VERSION,
  };
}
