import { AppPageShell } from "@/components/shared/app-page-shell";
import { SchedulesPageHeader } from "@/components/profile/tabs/developer/developer-page-header";
import { SchedulesPanelSkeleton } from "@/components/profile/tabs/developer/developer-panel-skeletons";

export default function Loading() {
  return (
    <AppPageShell className="flex flex-col gap-5">
      <SchedulesPageHeader />
      <SchedulesPanelSkeleton />
    </AppPageShell>
  );
}
