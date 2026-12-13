import { AppPageShell } from "@/components/shared/app-page-shell";
import { SupportHeader } from "@/components/support/support-header";
import { TicketListSkeleton } from "@/components/support/support-skeletons";

export default function Loading() {
  return (
    <AppPageShell maxWidth="max-w-6xl" padding="pb-10 sm:pb-12">
      <SupportHeader />
      <TicketListSkeleton />
    </AppPageShell>
  );
}
