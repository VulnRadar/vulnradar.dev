"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { AI_BOT_NAME, ROUTES } from "@/lib/config/client-constants";
import { openAiChat } from "@/components/ai-chat/open-chat";
import { EmailLink } from "@/components/shared/email-link";
import {
  CLOSED_TICKET_SLOT_HOURS,
  MAX_OPEN_TICKETS_PER_USER,
  TICKET_MESSAGE_MAX,
} from "@/lib/support/ticket-constants";
import { supportEmail } from "@/lib/config/support-email";

/** A link the size of a row, so the tap target is the row and not the text. */
const RAIL_LINK = cn(
  "-my-1.5 block rounded-sm py-1.5 text-primary hover:underline underline-offset-4",
  focus.ring,
);

/**
 * The right rail of /support: the other ways to reach the team, and the
 * limits a ticket runs under. Every number comes from ticket-constants (the
 * same ones the API enforces); only "in flight" is the viewer's own and is
 * passed in, null while the list is still loading.
 */
export function SupportRail({ inFlight }: { inFlight: number | null }) {
  const t = useTranslations("support");
  return (
    <aside
      data-skeleton-section="rail"
      className="rounded-xl border border-border bg-card"
    >
      <section className="p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("rail.otherWays")}
        </h2>
        <div className="mt-3 flex flex-col text-sm">
          <Link href={ROUTES.CONTACT} className={RAIL_LINK}>
            {t("rail.contactForm")}
          </Link>
          <EmailLink address={supportEmail()} reveal className={RAIL_LINK}>
            {t("rail.supportTeam")}
          </EmailLink>
          <Link href={ROUTES.DOCS} className={RAIL_LINK}>
            {t("rail.docs")}
          </Link>
          <button
            type="button"
            onClick={openAiChat}
            className={cn(RAIL_LINK, "text-left")}
          >
            {t("rail.askBot", { bot: AI_BOT_NAME })}
          </button>
        </div>
      </section>
      <section className="border-t border-border p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("rail.limits")}
        </h2>
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t("rail.inFlight")}</dt>
          <dd className="tabular-nums text-foreground">
            {inFlight === null
              ? t("rail.unknown")
              : t("rail.inFlightValue", {
                  count: inFlight,
                  max: MAX_OPEN_TICKETS_PER_USER,
                })}
          </dd>
          <dt className="text-muted-foreground">{t("rail.replyLength")}</dt>
          <dd className="text-foreground">
            {t("rail.replyLengthValue", { count: TICKET_MESSAGE_MAX })}
          </dd>
          <dt className="text-muted-foreground">{t("rail.closedSlot")}</dt>
          <dd className="text-foreground">
            {t("rail.closedSlotValue", { hours: CLOSED_TICKET_SLOT_HOURS })}
          </dd>
        </dl>
      </section>
    </aside>
  );
}
