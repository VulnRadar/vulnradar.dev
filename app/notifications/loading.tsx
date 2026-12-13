import { AppPageShell } from "@/components/shared/app-page-shell";
import { NotificationsHeader } from "@/components/notifications/notifications-header";
import { NotificationsPageSkeleton } from "@/components/notifications/notification-skeletons";

export default function Loading() {
  return (
    <AppPageShell maxWidth="max-w-6xl" padding="pb-10 sm:pb-12">
      <NotificationsHeader summary="Loading your notifications." />
      <NotificationsPageSkeleton />
    </AppPageShell>
  );
}
