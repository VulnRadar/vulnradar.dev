"use client";

import { Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";
import { BottomSheet } from "@/components/shared/bottom-sheet";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import type { WebhookDelivery } from "./types";
import { deliveryChip, type DeliveryTone } from "./webhook-display";

// Whole class strings: Tailwind only emits what it can read.
const CHIP_TONE: Record<DeliveryTone, string> = {
  ok: "bg-[hsl(var(--success))]/10 text-[hsl(var(--success))]",
  failed: "bg-destructive/10 text-destructive",
  none: "bg-[hsl(var(--warning))]/10 text-[hsl(var(--warning))]",
};

const DOT_TONE: Record<DeliveryTone, string> = {
  ok: "bg-[hsl(var(--success))]",
  failed: "bg-destructive",
  none: "bg-[hsl(var(--warning))]",
};

/**
 * One webhook's recent delivery attempts, in a bottom sheet (ledger 6k6). On a
 * phone the old in-row log pushed every card under it down and scrolled
 * sideways. Each attempt is a status chip of one fixed width, so the event name
 * and the time line up down the whole list whatever the status says, then the
 * response text under them.
 *
 * Mounted for the open webhook only. The live region is here from the first
 * frame, so loading, an error and the log all change inside it and are
 * announced.
 */
export function WebhookDeliveriesSheet({
  open,
  onOpenChange,
  webhookName,
  deliveries,
  loading,
  error,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  webhookName: string;
  deliveries: WebhookDelivery[];
  loading: boolean;
  error: string | null;
}) {
  const t = useTranslations("profileDeveloper");
  const fmt = useFormatters();
  return (
    <BottomSheet
      open={open}
      onOpenChange={onOpenChange}
      title={t("deliveries.title", { name: webhookName })}
      description={
        deliveries.length > 0
          ? t("deliveries.recent", { count: deliveries.length })
          : undefined
      }
      className="sm:mx-auto sm:max-w-xl"
    >
      <div
        aria-live="polite"
        aria-busy={loading}
        className="max-h-[65vh] overflow-y-auto"
      >
        {loading ? (
          <p className="flex items-center gap-2 px-2.5 py-4 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden />
            {t("deliveries.loading")}
          </p>
        ) : error ? (
          <p role="alert" className="px-2.5 py-4 text-sm text-destructive">
            {error}
          </p>
        ) : deliveries.length === 0 ? (
          <p className="max-w-prose px-2.5 py-4 text-sm leading-relaxed text-muted-foreground">
            {t("deliveries.empty")}
          </p>
        ) : (
          <ul className="divide-y divide-border/60">
            {deliveries.map((d) => {
              const chip = deliveryChip(d.http_status, t);
              const showDot = chip.tone !== "failed";
              return (
                <li
                  key={d.id}
                  className="grid grid-cols-[6.5rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-2.5 py-3"
                >
                  <span
                    className={cn(
                      "inline-flex w-[6.5rem] items-center justify-center gap-1.5 rounded-md px-2 py-1 text-center font-mono text-xs font-semibold leading-tight",
                      CHIP_TONE[chip.tone],
                    )}
                  >
                    {showDot && (
                      <span
                        aria-hidden
                        className={cn(
                          "h-1.5 w-1.5 rounded-full",
                          DOT_TONE[chip.tone],
                        )}
                      />
                    )}
                    {chip.label}
                  </span>
                  <span className="min-w-0 truncate font-mono text-sm text-foreground">
                    {d.event_type}
                  </span>
                  <time
                    dateTime={d.attempted_at}
                    className="text-right text-xs text-muted-foreground"
                  >
                    {fmt.dateTime(d.attempted_at) ?? d.attempted_at}
                  </time>
                  {d.response_snippet && (
                    <span
                      title={d.response_snippet}
                      className="col-span-3 truncate font-mono text-xs text-muted-foreground"
                    >
                      {d.response_snippet}
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </BottomSheet>
  );
}
