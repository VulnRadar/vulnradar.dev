"use client";

import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import type { TicketStatus } from "@/lib/support/ticket-constants";
import {
  STATUS_WORD_TONE,
  TICKET_TAB_IDS,
  type TicketTabId,
} from "@/components/support/ticket-model";

/** The state of a ticket as a word, coloured by who owes the next move. */
export function StatusWord({ status }: { status: TicketStatus }) {
  const t = useTranslations("support");
  return (
    <span className={cn("font-semibold", STATUS_WORD_TONE[status])}>
      {t(`status.${status}`)}
    </span>
  );
}

/**
 * Open, Resolved and closed, Shared with me. A tablist whose panel is the
 * list under it, so the active tab names the list and the arrow keys move
 * between tabs. The strip scrolls sideways rather than wrapping a label
 * when a translation is long.
 */
export function TicketTabs({
  active,
  counts,
  onChange,
  panelId,
}: {
  active: TicketTabId;
  counts: Record<TicketTabId, number> | null;
  onChange: (tab: TicketTabId) => void;
  panelId: string;
}) {
  const t = useTranslations("support");
  return (
    <div className="-mx-4 overflow-x-auto scrollbar-hide px-4 sm:mx-0 sm:px-0">
      <div
        role="tablist"
        aria-label={t("tabs.label")}
        className="flex w-max min-w-full gap-1 border-b border-border"
      >
        {TICKET_TAB_IDS.map((id) => {
          const on = id === active;
          return (
            <button
              key={id}
              id={`ticket-tab-${id}`}
              type="button"
              role="tab"
              aria-selected={on}
              aria-controls={panelId}
              tabIndex={on ? 0 : -1}
              onClick={() => onChange(id)}
              onKeyDown={(e) => {
                const step =
                  e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
                if (!step) return;
                e.preventDefault();
                const next =
                  TICKET_TAB_IDS[
                    (TICKET_TAB_IDS.indexOf(active) +
                      step +
                      TICKET_TAB_IDS.length) %
                      TICKET_TAB_IDS.length
                  ];
                onChange(next);
                document.getElementById(`ticket-tab-${next}`)?.focus();
              }}
              className={cn(
                "-mb-px shrink-0 whitespace-nowrap border-b-2 px-3 py-3 text-sm font-medium transition-colors",
                focus.ring,
                on
                  ? "border-primary text-foreground"
                  : "border-transparent text-muted-foreground hover:text-foreground",
              )}
            >
              {t(`tabs.${id}`)}
              {counts && (
                <span className="ml-1.5 text-xs font-medium tabular-nums text-muted-foreground">
                  {counts[id]}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
