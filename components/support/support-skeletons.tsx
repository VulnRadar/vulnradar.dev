"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useSupportSeed } from "./support-seed";
import {
  OPEN_TICKET_STATUSES,
  type TicketStatus,
} from "@/lib/support/ticket-constants";
import { Send } from "lucide-react";
import { MetaLine } from "@/components/shared/meta-line";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import { SupportRail } from "@/components/support/support-rail";
import { TicketTabs } from "@/components/support/ticket-parts";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { TICKET_MESSAGE_MAX } from "@/lib/support/ticket-constants";

/**
 * What /support looks like while the ticket list is on its way: the tab strip,
 * a panel of rows the height of real ones (14px title over a 12px meta line in
 * a py-3.5 row) and the rail. The page header and its button are not drawn
 * here because they need no data. Section names match the loaded view's
 * data-skeleton-section, in the same order.
 */
export function TicketListSkeleton() {
  const t = useTranslations("support");
  // The open tickets as the server knows them, so each title wraps and the
  // list is as long as the loaded one. Four stand-ins without them.
  const open = useSupportSeed().filter((x) =>
    OPEN_TICKET_STATUSES.includes(x.status as TicketStatus),
  );
  return (
    <SkeletonRegion label={t("skeleton.list")}>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_320px] md:items-start">
        <div className="min-w-0">
          <div data-skeleton-section="tabs" inert>
            <TicketTabs
              active="open"
              counts={null}
              onChange={() => {}}
              panelId="ticket-skeleton"
            />
          </div>
          <div
            data-skeleton-section="tickets"
            className="mt-4 divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-card"
          >
            {(open.length ? open : [null, null, null, null]).map((x, i) => (
              <div key={i} className="px-4 py-3.5">
                <span className="block truncate text-[15px] font-semibold">
                  <SkeletonText>
                    {x?.subject ?? t("thread.replyPlaceholder")}
                  </SkeletonText>
                </span>
                <MetaLine className="mt-1 text-[13px]">
                  <SkeletonText>
                    {t(`status.${x?.status ?? "awaiting_staff"}`)}
                  </SkeletonText>
                  <SkeletonText>
                    {t(`ticketCategory.${x?.category ?? "other"}`)}
                  </SkeletonText>
                  <SkeletonText>
                    {t("list.messageCount", { count: 2 })}
                  </SkeletonText>
                  <SkeletonText>00 00 0000</SkeletonText>
                </MetaLine>
              </div>
            ))}
          </div>
        </div>
        <div inert>
          <SupportRail inFlight={null} />
        </div>
      </div>
    </SkeletonRegion>
  );
}

/**
 * A thread on its way: the title block with its status strip, three message
 * bubbles alternating sides, and the composer. The "All tickets" row above
 * the panel is real, so it is not drawn.
 */
export function TicketThreadSkeleton() {
  const t = useTranslations("support");
  const id = useSearchParams()?.get("ticket");
  const ticket = useSupportSeed().find((x) => String(x.id) === id);
  const status = ticket?.status ?? "awaiting_staff";
  return (
    <SkeletonRegion label={t("skeleton.thread")}>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div data-skeleton-section="thread-header" className="p-4 sm:p-5">
          <p className="text-xl font-semibold tracking-tight sm:text-2xl">
            <SkeletonText>
              {ticket?.subject ?? t("thread.replyPlaceholder")}
            </SkeletonText>
          </p>
          <MetaLine className="mt-2 text-sm">
            <SkeletonText>{t(`status.${status}`)}</SkeletonText>
            <SkeletonText>
              {t(`ticketCategory.${ticket?.category ?? "other"}`)}
            </SkeletonText>
            <SkeletonText>
              {t("thread.opened", { date: "00 00 0000" })}
            </SkeletonText>
            <SkeletonText>{t("thread.ticketNumber", { id: 100 })}</SkeletonText>
          </MetaLine>
          {/* The status strip of a ticket still in play, the usual one to
              open: its sentence and its two buttons. */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border bg-muted/30 px-3.5 py-2.5">
            <p className="text-sm leading-relaxed">
              <SkeletonText>{t(`statusNext.${status}`)}</SkeletonText>
            </p>
            <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:flex-col">
              {[t("thread.markResolved"), t("thread.close")].map((label) => (
                <Button
                  key={label}
                  size="sm"
                  variant="outline"
                  className="h-11 px-3 max-sm:w-full sm:h-8"
                  tabIndex={-1}
                >
                  <SkeletonText>{label}</SkeletonText>
                </Button>
              ))}
            </div>
          </div>
        </div>
        <div
          data-skeleton-section="messages"
          data-skeleton-varies="rows"
          className="grid max-h-[32rem] gap-[18px] overflow-y-auto border-t border-border px-4 py-5 sm:px-[18px]"
        >
          {/* One-line and two-line messages, in the bubble's own type. */}
          {[
            { side: "end", lines: 1 },
            { side: "start", lines: 2 },
            { side: "end", lines: 1 },
            { side: "start", lines: 2 },
          ].map(({ side, lines }, i) => (
            <div
              key={i}
              className={`flex flex-col gap-1 ${side === "end" ? "items-end" : "items-start"}`}
            >
              <SkeletonBlock width={140} height={16} />
              <div className="flex flex-col rounded-lg border border-border/60 px-3.5 py-2.5 text-[15px] leading-relaxed">
                {Array.from({ length: lines }, (_, line) => (
                  <SkeletonText key={line} width={220} />
                ))}
              </div>
            </div>
          ))}
        </div>
        {/* The reply box needs no data, so it is the real one, switched off. */}
        <div
          data-skeleton-section="composer"
          inert
          className="space-y-2.5 border-t border-border bg-card/50 px-4 py-3.5"
        >
          <Textarea
            aria-label={t("thread.replyLabel")}
            placeholder={t("thread.replyPlaceholder")}
            rows={3}
            disabled
            className="min-h-[84px] resize-none bg-background"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs tabular-nums text-muted-foreground">
              {t("thread.replyCounter", { count: 0, max: TICKET_MESSAGE_MAX })}
            </span>
            <Button
              type="button"
              className="h-11 gap-1.5 px-4 max-sm:w-full sm:h-9"
              disabled
            >
              <Send className="h-3.5 w-3.5" aria-hidden="true" />
              {t("thread.sendReply")}
            </Button>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
