"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { SupportHeader } from "@/components/support/support-header";
import {
  TicketListSkeleton,
  TicketThreadSkeleton,
} from "@/components/support/support-skeletons";

/**
 * /support?ticket=<id> opens a thread, not the list (SupportTickets asks the
 * same question of the param), so its fallback is the thread's shape.
 * useSearchParams answers on the server too, so the first HTML is already the
 * right one.
 */
export default function Loading() {
  const thread = /^\d+$/.test(useSearchParams()?.get("ticket") ?? "");
  return thread ? <TicketThreadRouteSkeleton /> : <TicketListRouteSkeleton />;
}

function TicketListRouteSkeleton() {
  const t = useTranslations("support");
  return (
    <AppPageShell maxWidth="max-w-6xl" padding="pb-10 sm:pb-12">
      <SupportHeader
        action={
          <Button
            className="h-11 shrink-0 gap-1.5 px-4 max-sm:w-full sm:h-9"
            disabled
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {t("list.newTicket")}
          </Button>
        }
      />
      <TicketListSkeleton />
    </AppPageShell>
  );
}

/** The "All tickets" row, then the thread. */
function TicketThreadRouteSkeleton() {
  return (
    <AppPageShell maxWidth="max-w-6xl" padding="pb-10 sm:pb-12">
      <div className="pb-3 pt-4 sm:pt-6">
        <SkeletonBlock width={120} className="h-11 sm:h-9" />
      </div>
      <TicketThreadSkeleton />
    </AppPageShell>
  );
}
