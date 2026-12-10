"use client";

import { CalendarClock } from "lucide-react";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { SchedulesPageHeader } from "@/components/profile/tabs/developer/developer-page-header";
import { SchedulesPanelSkeleton } from "@/components/profile/tabs/developer/developer-panel-skeletons";
import { SchedulesSection } from "@/components/profile/tabs/developer/schedules-section";
import { useSchedulesManager } from "@/components/profile/tabs/developer/use-schedules-manager";
import { useClientConfig } from "@/lib/hooks/use-client-config";

/**
 * Scheduled scans, as a page of its own (it was Profile > Developer >
 * Schedules). "Scan this site on a schedule" on a result still lands here with
 * ?schedule= and the options, and the form starts filled in. Signed-in only,
 * by the same middleware and list-request guard as the Alerts page.
 */
export default function SchedulesPage() {
  const flags = useClientConfig();
  const { loading, sectionProps, confirmDialog } = useSchedulesManager();

  return (
    <AppPageShell className="flex flex-col gap-5">
      <SchedulesPageHeader />

      {!flags.loaded || loading ? (
        <SchedulesPanelSkeleton />
      ) : !flags.featureScheduledScans ? (
        <EmptyState
          icon={CalendarClock}
          title="Scheduled scans are turned off"
          description="This deployment has scheduled scans disabled, so there is nothing to set up here."
        />
      ) : (
        <SchedulesSection {...sectionProps} />
      )}

      {confirmDialog}
    </AppPageShell>
  );
}
