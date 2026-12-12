"use client";

import { Webhook } from "lucide-react";
import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { AlertsPageHeader } from "@/components/profile/tabs/developer/developer-page-header";
import { WebhooksPanelSkeleton } from "@/components/profile/tabs/developer/developer-panel-skeletons";
import { useWebhooksManager } from "@/components/profile/tabs/developer/use-webhooks-manager";
import { WebhooksSection } from "@/components/profile/tabs/developer/webhooks-section";
import { useClientConfig } from "@/lib/hooks/use-client-config";

/**
 * Alerts and webhooks, as a page of its own. It was a sub-tab of Profile >
 * Developer, which put a channel for finished scans three levels down from the
 * place people go when a scan turns up something. Signed-in only: the shell's
 * middleware sends an anonymous visit to /login, and the list request sends a
 * session that has just expired there too, the way the profile page does.
 */
export default function AlertsPage() {
  const t = useTranslations("profileDeveloper");
  const flags = useClientConfig();
  const { loading, sectionProps, confirmDialog } = useWebhooksManager();

  return (
    <AppPageShell className="flex flex-col gap-5">
      <AlertsPageHeader />

      {!flags.loaded || loading ? (
        <WebhooksPanelSkeleton />
      ) : !flags.featureWebhooks ? (
        <EmptyState
          icon={Webhook}
          title={t("alertsPage.offTitle")}
          description={t("alertsPage.offBody")}
        />
      ) : (
        <WebhooksSection {...sectionProps} />
      )}

      {confirmDialog}
    </AppPageShell>
  );
}
