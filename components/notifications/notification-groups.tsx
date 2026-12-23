import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Bell } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import {
  groupFeed,
  type FeedItem,
} from "@/components/notifications/notification-model";

/** A group's label. A paragraph, not a heading: it names rows, not a section. */
function GroupLabel({ children }: { children: string }) {
  return (
    <p className="border-t border-border/70 bg-muted/30 px-4 py-2.5 text-[12.5px] font-semibold text-muted-foreground first:border-t-0">
      {children}
    </p>
  );
}

/** Unread, then Earlier, inside the page's panel. */
export function NotificationGroups({
  items,
  renderRow,
}: {
  items: readonly FeedItem[];
  renderRow: (item: FeedItem) => ReactNode;
}) {
  const t = useTranslations("notifications");
  const { unread, earlier } = groupFeed(items);
  return (
    <>
      {unread.length > 0 && (
        <section aria-label={t("page.groupUnread")}>
          <GroupLabel>{t("page.groupUnread")}</GroupLabel>
          <div className="divide-y divide-border/70">
            {unread.map(renderRow)}
          </div>
        </section>
      )}
      {earlier.length > 0 && (
        <section aria-label={t("page.groupEarlier")}>
          <GroupLabel>{t("page.groupEarlier")}</GroupLabel>
          <div className="divide-y divide-border/70">
            {earlier.map(renderRow)}
          </div>
        </section>
      )}
    </>
  );
}

export function NotificationsEmpty() {
  const t = useTranslations("notifications");
  return (
    <EmptyState
      icon={Bell}
      title={t("page.emptyTitle")}
      description={t("page.emptyBody")}
    />
  );
}
