"use client";

import { createContext, useContext, type ReactNode } from "react";
import { useTranslations } from "next-intl";
import {
  broadcastItem,
  userItem,
  versionItem,
  type FeedItem,
  type Translate,
} from "@/components/notifications/notification-model";
import type { NotificationShape } from "@/lib/notifications/first-paint";

const Seed = createContext<NotificationShape | null>(null);

/** Lets the list's loading picture take the shape of the list that follows. */
export function NotificationSeed({
  value,
  children,
}: {
  value: NotificationShape | null;
  children: ReactNode;
}) {
  return <Seed value={value}>{children}</Seed>;
}

/** The rows as useNotificationFeed will list them; null when not known. */
export function useSeededItems(): FeedItem[] | null {
  const t = useTranslations("notifications") as Translate;
  const shape = useContext(Seed);
  if (!shape) return null;
  return [
    // No time: "2 minutes ago" may read otherwise by the time it is hydrated.
    ...shape.rows.map((n) => ({ ...userItem(n, t), createdAt: null })),
    ...(shape.showVersion ? [versionItem(t)] : []),
    ...shape.broadcasts.map((n) => ({ ...broadcastItem(n, t), read: n.read })),
  ];
}
