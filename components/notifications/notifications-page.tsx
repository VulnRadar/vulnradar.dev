"use client";

import { useState } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { AlertCircle, Check, SlidersHorizontal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { useConfirm } from "@/components/shared/use-confirm";
import { NotificationsHeader } from "@/components/notifications/notifications-header";
import {
  NotificationGroups,
  NotificationsEmpty,
} from "@/components/notifications/notification-groups";
import { NotificationRow } from "@/components/notifications/notification-row";
import {
  NotificationsPageSkeleton,
  NotificationsSummarySkeleton,
} from "@/components/notifications/notification-skeletons";
import { useNotificationFeed } from "@/components/notifications/use-notification-feed";
import { useSeededItems } from "@/components/notifications/notification-seed";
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

/**
 * Everything the bell holds, as a page: Unread, then Earlier, each row with
 * the same inline actions the bell offers, Mark all read, a link to the
 * preferences that choose what also emails you, and Load more past 25 rows.
 */
export function NotificationsPage() {
  const t = useTranslations("notifications");
  const feed = useNotificationFeed();
  const seeded = useSeededItems();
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

  const decline = (item: FeedItem) =>
    confirm({
      title: t("decline.title"),
      description: t("decline.description", { title: item.title }),
      confirmLabel: t("decline.confirm"),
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

  // What the header and the closing line go by until the feed itself is in.
  const listed = feed.pending ? seeded : feed.items;
  const failed = feed.loadError && feed.items.length === 0;

  return (
    <>
      <NotificationsHeader
        summary={
          feed.pending ? (
            <NotificationsSummarySkeleton />
          ) : (
            t("page.summary", { count: unread.length })
          )
        }
      >
        <div className="flex flex-wrap items-center gap-2 max-sm:w-full">
          {(!listed || listed.some((i) => !i.read)) && (
            <Button
              disabled={feed.pending}
              variant="outline"
              size="sm"
              className="h-11 gap-1.5 px-3 max-sm:flex-1 sm:h-8"
              data-primary-action
              data-mark-all-read=""
              onClick={() => void feed.markAllRead()}
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              {t("page.markAllRead")}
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
              {t("page.preferences")}
            </Link>
          </Button>
        </div>
      </NotificationsHeader>

      {feed.pending ? (
        <NotificationsPageSkeleton />
      ) : failed ? (
        <EmptyState
          icon={AlertCircle}
          tone="error"
          title={online ? t("page.loadFailed") : t("offline")}
          description={t("page.loadFailedBody")}
          action={
            <Button
              size="sm"
              variant="outline"
              className="h-9 px-3"
              onClick={feed.reload}
            >
              {t("tryAgain")}
            </Button>
          }
        />
      ) : feed.items.length === 0 ? (
        <NotificationsEmpty />
      ) : (
        <>
          <div
            ref={panelRef}
            data-skeleton-section="notifications"
            className="max-w-[860px] overflow-hidden rounded-xl border border-border bg-card"
          >
            <NotificationGroups items={shown} renderRow={renderRow} />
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
                {t("page.loadMore", {
                  count: Math.min(hidden, LOAD_MORE_STEP),
                })}
              </Button>
              <span className="text-xs text-muted-foreground">
                {t("page.shown", {
                  shown: shown.length,
                  total: ordered.length,
                })}
              </span>
            </div>
          )}
        </>
      )}
      {!failed && listed?.length !== 0 && (
        <p className="mt-4 text-sm text-muted-foreground">
          {t.rich("page.footer", {
            link: (chunks) => (
              <Link
                href={PREFERENCES_HREF}
                className={cn(
                  "-my-1.5 inline-block rounded-sm py-1.5 text-primary underline-offset-4 hover:underline",
                  focus.ring,
                )}
              >
                {chunks}
              </Link>
            ),
          })}
        </p>
      )}
      {confirmDialog}
    </>
  );
}
