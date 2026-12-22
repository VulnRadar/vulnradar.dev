import { AppPageShell } from "@/components/shared/app-page-shell";
import { NotificationsHeader } from "@/components/notifications/notifications-header";
import { SkeletonBlock } from "@/components/shared/skeleton";
import {
  NotificationsPageSkeleton,
  NotificationsSummarySkeleton,
} from "@/components/notifications/notification-skeletons";

export default function Loading() {
  return (
    <AppPageShell maxWidth="max-w-6xl" padding="pb-10 sm:pb-12">
      <NotificationsHeader summary={<NotificationsSummarySkeleton />}>
        {/* The Preferences button's room, so the list does not move. */}
        <SkeletonBlock className="h-11 max-sm:w-full sm:h-8 sm:w-32" />
      </NotificationsHeader>
      <NotificationsPageSkeleton />
    </AppPageShell>
  );
}
