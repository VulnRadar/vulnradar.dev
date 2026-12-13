"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useAuth } from "@/components/providers/auth-provider";
import { Button } from "@/components/ui/button";
import { NewTicketDialog } from "@/components/support/new-ticket-dialog";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { ROUTES } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";

/**
 * The "Support Ticket" category on /contact. A ticket is a thread that lives
 * on /support, so signed in this opens that page's New ticket dialog right
 * here and, once the ticket exists, goes to its thread. Signed out there is no
 * thread to open, so it says what a ticket is and where to sign in.
 */
export function ContactTicketEntry() {
  const t = useTranslations("support");
  const { me, isLoading } = useAuth();
  const router = useRouter();
  const [open, setOpen] = useState(true);

  // Reserve the space instead of leaving a gap in the page while the auth
  // check is in flight.
  if (isLoading) {
    return (
      <SkeletonRegion label={t("ticketEntry.loading")}>
        <div className="rounded-xl border border-border/50 bg-card/50 p-5">
          <SkeletonBlock width={192} height={20} />
          <div className="mt-3 space-y-2">
            <SkeletonBlock width="100%" height={16} />
            <SkeletonBlock width="66%" height={16} />
          </div>
        </div>
      </SkeletonRegion>
    );
  }

  if (!me) {
    return (
      <div className="rounded-xl border border-border/50 bg-card/50 p-5 text-sm text-muted-foreground">
        {t.rich("ticketEntry.signIn", {
          link: (chunks) => (
            <Link
              href={ROUTES.LOGIN}
              className={cn(
                "rounded-sm text-primary hover:underline",
                focus.ring,
              )}
            >
              {chunks}
            </Link>
          ),
        })}
      </div>
    );
  }

  return (
    <section className="rounded-xl border border-border/50 bg-card/50 p-5">
      <h2 className="text-base font-semibold tracking-tight text-foreground">
        {t("ticketEntry.heading")}
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {t("ticketEntry.body")}
      </p>
      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <Button
          className="h-11 gap-1.5 px-4 sm:h-9"
          data-primary-action
          aria-haspopup="dialog"
          onClick={() => setOpen(true)}
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          {t("ticketEntry.newTicket")}
        </Button>
        <Button
          asChild
          variant="outline"
          className="h-11 px-4 sm:h-9"
          data-primary-action
        >
          <Link href={ROUTES.SUPPORT}>{t("ticketEntry.yourTickets")}</Link>
        </Button>
      </div>
      {open && (
        <NewTicketDialog
          onClose={() => setOpen(false)}
          onCreated={(id) => router.push(`${ROUTES.SUPPORT}?ticket=${id}`)}
        />
      )}
    </section>
  );
}
