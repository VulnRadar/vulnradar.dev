import { AppPageShell } from "@/components/shared/app-page-shell";
import { AlertsPageHeader } from "@/components/profile/tabs/developer/developer-page-header";
import { WebhooksPanelSkeleton } from "@/components/profile/tabs/developer/developer-panel-skeletons";

export default function Loading() {
  return (
    <AppPageShell className="flex flex-col gap-5">
      <AlertsPageHeader />
      <WebhooksPanelSkeleton />
    </AppPageShell>
  );
}
