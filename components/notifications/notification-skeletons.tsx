"use client";

import { useTranslations } from "next-intl";
import {
  NotificationGroups,
  NotificationsEmpty,
} from "@/components/notifications/notification-groups";
import {
  LOAD_MORE_STEP,
  windowRows,
  type FeedItem,
} from "@/components/notifications/notification-model";
import { NotificationRow } from "@/components/notifications/notification-row";
import { useSeededItems } from "@/components/notifications/notification-seed";
import {
  SKELETON_BLANK,
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";

const noop = () => {};

/**
 * One row of the list, as a picture: the dot's column, a 20px title line, a
 * 22px line of text, and the last line, in the row's real padding. That line is
 * 20px where the notice offers an action and 16px where it only has its meta.
 */
function SkeletonNotificationRow({
  widths,
  action,
}: {
  widths: [string, string];
  action: boolean;
}) {
  return (
    <div className="grid grid-cols-[10px_minmax(0,1fr)_44px] gap-2.5 py-3.5 pl-4 pr-2 sm:grid-cols-[10px_minmax(0,1fr)_28px] sm:gap-3 sm:pr-3">
      <span />
      <div className="min-w-0">
        <SkeletonBlock width={widths[0]} height={20} />
        <div className="mt-0.5">
          <SkeletonBlock width={widths[1]} height={22} />
        </div>
        <div className="mt-1.5">
          <SkeletonBlock width="30%" height={action ? 20 : 16} />
        </div>
      </div>
      <span />
    </div>
  );
}

const ROWS: { widths: [string, string]; action: boolean }[] = [
  { widths: ["70%", "90%"], action: true },
  { widths: ["58%", "80%"], action: true },
  { widths: ["66%", "86%"], action: false },
  { widths: ["52%", "74%"], action: false },
  { widths: ["62%", "84%"], action: true },
  { widths: ["56%", "78%"], action: false },
];

/** The summary line before the count is known: the sentence's own length. */
export function NotificationsSummarySkeleton() {
  const t = useTranslations("notifications");
  return <SkeletonText>{t("page.summary", { count: 5 })}</SkeletonText>;
}

/** The real rows, for their size. */
function SeededGroups({ items }: { items: FeedItem[] }) {
  return (
    <div className={SKELETON_BLANK}>
      <NotificationGroups
        items={windowRows(items, LOAD_MORE_STEP).shown}
        renderRow={(item) => (
          <NotificationRow
            key={item.key}
            item={item}
            busy={false}
            onFollow={noop}
            onAccept={noop}
            onDecline={noop}
            onDismiss={noop}
          />
        )}
      />
    </div>
  );
}

/**
 * The Notifications page's list on its way: the rows the server already read,
 * or stand-ins when it did not. The title, the summary line and the two header
 * buttons need no data and are not drawn.
 */
export function NotificationsPageSkeleton() {
  const t = useTranslations("notifications");
  const items = useSeededItems();
  return (
    <SkeletonRegion label={t("page.loading")}>
      {items?.length === 0 ? (
        <div className={SKELETON_BLANK}>
          <NotificationsEmpty />
        </div>
      ) : (
        <div
          data-skeleton-section="notifications"
          className="max-w-[860px] overflow-hidden rounded-xl border border-border bg-card"
        >
          {items ? (
            <SeededGroups items={items} />
          ) : (
            <>
              {/* The group's heading ("Unread"), which almost every list opens on. */}
              <p className="bg-muted/30 px-4 py-2.5 text-[12.5px] font-semibold">
                <SkeletonText>{t("page.groupUnread")}</SkeletonText>
              </p>
              <div className="divide-y divide-border/70">
                {ROWS.map((row, i) => (
                  <SkeletonNotificationRow key={i} {...row} />
                ))}
              </div>
            </>
          )}
        </div>
      )}
    </SkeletonRegion>
  );
}

/** The bell panel's rows on their way: three, the height of real ones. */
export function BellPanelSkeleton() {
  const t = useTranslations("notifications");
  return (
    <SkeletonRegion label={t("bell.loading")}>
      <div data-skeleton-section="rows" className="divide-y divide-border/70">
        {ROWS.slice(0, 3).map((row, i) => (
          <SkeletonNotificationRow key={i} {...row} />
        ))}
      </div>
    </SkeletonRegion>
  );
}
