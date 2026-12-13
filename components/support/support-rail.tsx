"use client";

import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import {
  AI_BOT_NAME,
  ROUTES,
  SUPPORT_EMAIL,
} from "@/lib/config/client-constants";
import { openAiChat } from "@/components/ai-chat/open-chat";
import { EmailLink } from "@/components/shared/email-link";
import {
  CLOSED_TICKET_SLOT_HOURS,
  MAX_OPEN_TICKETS_PER_USER,
  TICKET_MESSAGE_MAX,
} from "@/lib/support/ticket-constants";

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
  return (
    <aside
      data-skeleton-section="rail"
      className="rounded-xl border border-border bg-card"
    >
      <section className="p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          Other ways to reach us
        </h2>
        <div className="mt-3 flex flex-col text-sm">
          <Link href={ROUTES.CONTACT} className={RAIL_LINK}>
            Contact form, no ticket
          </Link>
          <EmailLink address={SUPPORT_EMAIL} reveal className={RAIL_LINK}>
            our support team
          </EmailLink>
          <Link href={ROUTES.DOCS} className={RAIL_LINK}>
            Documentation
          </Link>
          <button
            type="button"
            onClick={openAiChat}
            className={cn(RAIL_LINK, "text-left")}
          >
            Ask {AI_BOT_NAME}, the AI assistant
          </button>
        </div>
      </section>
      <section className="border-t border-border p-4 sm:p-5">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          Limits
        </h2>
        <dl className="mt-3 grid grid-cols-[1fr_auto] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">Tickets in flight</dt>
          <dd className="tabular-nums text-foreground">
            {inFlight === null
              ? "Unknown"
              : `${inFlight} of ${MAX_OPEN_TICKETS_PER_USER}`}
          </dd>
          <dt className="text-muted-foreground">Reply length</dt>
          <dd className="text-foreground">
            {TICKET_MESSAGE_MAX.toLocaleString("en-US")} characters
          </dd>
          <dt className="text-muted-foreground">Closed ticket slot</dt>
          <dd className="text-foreground">
            Frees after {CLOSED_TICKET_SLOT_HOURS} h
          </dd>
        </dl>
      </section>
    </aside>
  );
}
