"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import { ArrowRight, LayoutDashboard } from "lucide-react";
import { BILLING_ENABLED, ROUTES } from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import { demoAccountLinks } from "./demo-account-links";

/**
 * The closing panel under a demo report. `scanned` is the target of the result
 * above it, when there is one; `onScanAgain` puts "Run scan again" beside the
 * account button, as the page's mock has it.
 */
export function DemoCTA({
  scanned,
  onScanAgain,
}: {
  scanned?: string;
  onScanAgain?: () => void;
}) {
  const { me } = useAuth();
  const isLoggedIn = !!me?.userId;
  const links = demoAccountLinks(scanned);

  return (
    <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 sm:pb-14">
      <div className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-[22px]">
        <div className="min-w-0 max-w-2xl">
          <h2 className="text-lg font-semibold tracking-tight text-foreground text-balance">
            {isLoggedIn
              ? "Now point it at something you own"
              : "That was our site. Try yours."}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {isLoggedIn
              ? "The dashboard scans any URL you control, keeps the history, and hands the same results to the API."
              : links
                ? `Create a free account to keep this result and get an email when ${links.host} changes.`
                : "An account gets you your own URLs, saved history you can diff against later, and an API token for CI."}
          </p>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:shrink-0">
          {onScanAgain && (
            <Button variant="outline" onClick={onScanAgain}>
              Run scan again
            </Button>
          )}
          {isLoggedIn ? (
            <Button asChild className="gap-2 max-sm:h-11" data-primary-action>
              <Link href={links?.dashboard ?? ROUTES.DASHBOARD}>
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                {links
                  ? `Scan ${links.host} from your dashboard`
                  : "Go to Dashboard"}
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild className="gap-2 max-sm:h-11" data-primary-action>
                <Link href={links?.signup ?? ROUTES.SIGNUP}>
                  Create a free account
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              {BILLING_ENABLED && (
                <Button asChild variant="outline">
                  <Link href={ROUTES.PRICING}>See the limits</Link>
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
