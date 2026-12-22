"use client";

import { useTranslations } from "next-intl";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";

/**
 * One row of the list, as a picture: the dot's column, a 20px title line, a
 * 22px line of text, and the action and meta line, in the row's real padding.
 */
function SkeletonNotificationRow({ widths }: { widths: [string, string] }) {
  return (
    <div className="grid grid-cols-[10px_minmax(0,1fr)_44px] gap-2.5 py-3.5 pl-4 pr-2 sm:grid-cols-[10px_minmax(0,1fr)_28px] sm:gap-3 sm:pr-3">
      <span />
      <div className="min-w-0">
        <SkeletonBlock width={widths[0]} height={20} />
        <div className="mt-0.5">
          <SkeletonBlock width={widths[1]} height={22} />
        </div>
        <div className="mt-1.5">
          <SkeletonBlock width="30%" height={20} />
        </div>
      </div>
      <span />
    </div>
  );
}

const ROW_WIDTHS: [string, string][] = [
  ["70%", "90%"],
  ["58%", "80%"],
  ["66%", "86%"],
  ["52%", "74%"],
  ["62%", "84%"],
];

/** The summary line before the count is known: the sentence's own length. */
export function NotificationsSummarySkeleton() {
  const t = useTranslations("notifications");
  return <SkeletonText>{t("page.summary", { count: 5 })}</SkeletonText>;
}

/**
 * The Notifications page's list on its way. The title, the summary line and
 * the two header buttons need no data and are not drawn.
 */
export function NotificationsPageSkeleton() {
  const t = useTranslations("notifications");
  return (
    <SkeletonRegion label={t("page.loading")}>
      <div
        data-skeleton-section="notifications"
        className="max-w-[860px] divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card"
      >
        {/* The group's heading ("Unread"), which almost every list opens on. */}
        <p className="bg-muted/30 px-4 py-2.5 text-[12.5px] font-semibold">
          <SkeletonText>{t("page.groupUnread")}</SkeletonText>
        </p>
        {ROW_WIDTHS.map((w, i) => (
          <SkeletonNotificationRow key={i} widths={w} />
        ))}
      </div>
    </SkeletonRegion>
  );
}

/** The bell panel's rows on their way: three, the height of real ones. */
export function BellPanelSkeleton() {
  const t = useTranslations("notifications");
  return (
    <SkeletonRegion label={t("bell.loading")}>
      <div data-skeleton-section="rows" className="divide-y divide-border/70">
        {ROW_WIDTHS.slice(0, 3).map((w, i) => (
          <SkeletonNotificationRow key={i} widths={w} />
        ))}
      </div>
    </SkeletonRegion>
  );
}
