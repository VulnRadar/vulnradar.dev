"use client";

import { useState } from "react";
import Link from "next/link";
import { AlertCircle, Bell, Check, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { useConfirm } from "@/components/shared/use-confirm";
import { NotificationsHeader } from "@/components/notifications/notifications-header";
import { NotificationRow } from "@/components/notifications/notification-row";
import { NotificationsPageSkeleton } from "@/components/notifications/notification-skeletons";
import { useNotificationFeed } from "@/components/notifications/use-notification-feed";
import { useRemovalFocus } from "@/components/notifications/use-removal-focus";
import {
  LOAD_MORE_STEP,
  groupFeed,
  windowRows,
  type FeedItem,
} from "@/components/notifications/notification-model";
import { ROUTES } from "@/lib/config/client-constants";
import { useOnline } from "@/lib/hooks/use-online";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";

const PREFERENCES_HREF = `${ROUTES.PROFILE}?tab=notifications`;

/** A group's label. A paragraph, not a heading: it names rows, not a section. */
function GroupLabel({ children }: { children: string }) {
  return (
    <p className="border-t border-border/70 bg-muted/30 px-4 py-2.5 text-[12.5px] font-semibold text-muted-foreground first:border-t-0">
      {children}
    </p>
  );
}

/**
 * Everything the bell holds, as a page: Unread, then Earlier, each row with
 * the same inline actions the bell offers, Mark all read, a link to the
 * preferences that choose what also emails you, and Load more past 25 rows.
 */
export function NotificationsPage() {
  const feed = useNotificationFeed();
  const online = useOnline();
  const { confirm, confirmDialog } = useConfirm();
  const [limit, setLimit] = useState(LOAD_MORE_STEP);
  const { unread, earlier } = groupFeed(feed.items);
  const rowKeys = feed.items.map((i) => i.key).join(",");
  const { panelRef, remember, forget } = useRemovalFocus(rowKeys, true);

  // The two groups share one window, so "Load more" is one control that
  // reveals the next rows in reading order, whichever group they are in.
  const ordered = [...unread, ...earlier];
  const { shown, hidden } = windowRows(ordered, limit);
  const shownUnread = shown.filter((i) => !i.read);
  const shownEarlier = shown.filter((i) => i.read);

  const decline = (item: FeedItem) =>
    confirm({
      title: "Decline this invitation?",
      description: `${item.title}. The person who invited you can invite you again.`,
      confirmLabel: "Decline",
      danger: true,
      onConfirm: () => feed.declineInvite(item.key),
    });

  const renderRow = (item: FeedItem) => (
    <NotificationRow
      key={item.key}
      item={item}
      busy={feed.actingKey === item.key}
      onFollow={() => void feed.markRead(item.key)}
      onAccept={() => void feed.acceptInvite(item.key)}
      onDecline={() => decline(item)}
      onDismiss={(button) => {
        remember(button);
        void feed.dismiss(item.key).then((ok) => {
          if (!ok) forget();
        });
      }}
    />
  );

  const failed = feed.loadError && feed.items.length === 0;

  return (
    <>
      <NotificationsHeader
        summary={
          feed.loading
            ? "Loading your notifications."
            : `${unread.length === 0 ? "Nothing unread." : `${unread.length} unread.`} Invites, scan alerts, ticket replies and staff notices land here.`
        }
      >
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {unread.length > 0 && (
            <Button
              variant="outline"
              size="sm"
              className="h-11 gap-1.5 px-3 max-sm:flex-1 sm:h-8"
              data-primary-action
              data-mark-all-read=""
              onClick={() => void feed.markAllRead()}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              Mark all read
            </Button>
          )}
          <Button
            asChild
            variant="outline"
            size="sm"
            className="h-11 gap-1.5 px-3 max-sm:flex-1 sm:h-8"
            data-primary-action
          >
            <Link href={PREFERENCES_HREF}>
              <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
              Preferences
            </Link>
          </Button>
        </div>
      </NotificationsHeader>

      {feed.loading ? (
        <NotificationsPageSkeleton />
      ) : failed ? (
        <EmptyState
          icon={AlertCircle}
          tone="error"
          title={
            online
              ? "Could not load your notifications"
              : "You are offline, so this could not be checked"
          }
          description="Check your connection. Nothing was lost: your notifications are still on the server."
          action={
            <Button
              size="sm"
              variant="outline"
              className="h-9 px-3"
              onClick={feed.reload}
            >
              Try again
            </Button>
          }
        />
      ) : feed.items.length === 0 ? (
        <EmptyState
          icon={Bell}
          title="All caught up"
          description="Scan results, team invites and account changes show up here when they happen. You choose which of them also email you."
        />
      ) : (
        <>
          <div
            ref={panelRef}
            data-skeleton-section="notifications"
            className="max-w-[860px] overflow-hidden rounded-xl border border-border bg-card"
          >
            {shownUnread.length > 0 && (
              <section aria-label="Unread">
                <GroupLabel>Unread</GroupLabel>
                <div className="divide-y divide-border/70">
                  {shownUnread.map(renderRow)}
                </div>
              </section>
            )}
            {shownEarlier.length > 0 && (
              <section aria-label="Earlier">
                <GroupLabel>Earlier</GroupLabel>
                <div className="divide-y divide-border/70">
                  {shownEarlier.map(renderRow)}
                </div>
              </section>
            )}
          </div>
          {hidden > 0 && (
            <div className="mt-4 flex max-w-[860px] flex-wrap items-center justify-center gap-3">
              <Button
                variant="outline"
                size="sm"
                className="h-11 px-4 max-sm:w-full sm:h-8"
                data-primary-action
                onClick={() => setLimit((n) => n + LOAD_MORE_STEP)}
              >
                Load {Math.min(hidden, LOAD_MORE_STEP)} more
              </Button>
              <span className="text-xs text-muted-foreground">
                {shown.length} of {ordered.length} shown
              </span>
            </div>
          )}
          <p className="mt-4 text-sm text-muted-foreground">
            Dismissing removes a row.{" "}
            <Link
              href={PREFERENCES_HREF}
              className={cn(
                "-my-1.5 inline-block rounded-sm py-1.5 text-primary underline-offset-4 hover:underline",
                focus.ring,
              )}
            >
              Choose which of these also email you
            </Link>
            .
          </p>
        </>
      )}
      {confirmDialog}
    </>
  );
}
