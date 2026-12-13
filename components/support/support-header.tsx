import type { ReactNode } from "react";
import Link from "next/link";
import { cn } from "@/lib/ui/utils";
import { focus } from "@/lib/ui/animations";
import { APP_NAME, ROUTES } from "@/lib/config/client-constants";

/**
 * The title block of /support's list view. It needs no data, so the page and
 * its route-level loading state both render it and the title never moves when
 * the list arrives. H1 Tier B (CLAUDE.md): a tool reached from inside the app.
 */
export function SupportHeader({ action }: { action?: ReactNode }) {
  return (
    <header className="flex flex-wrap items-start justify-between gap-3 pb-4 pt-6 sm:pt-8">
      <div className="min-w-0 max-sm:basis-full sm:flex-1">
        <h1 className="text-xl font-semibold tracking-tight text-balance text-foreground sm:text-2xl">
          Support
        </h1>
        <p className="mt-1.5 max-w-[68ch] text-sm text-muted-foreground">
          Your tickets with the {APP_NAME} team. A reply lands here, by email
          and in{" "}
          <Link
            href={ROUTES.NOTIFICATIONS}
            className={cn(
              "-my-1.5 inline-block rounded-sm py-1.5 text-primary underline-offset-4 hover:underline",
              focus.ring,
            )}
          >
            your notifications
          </Link>
          .
        </p>
      </div>
      {action}
    </header>
  );
}
