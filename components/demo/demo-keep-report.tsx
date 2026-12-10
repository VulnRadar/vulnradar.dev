"use client";

import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  BILLING_ENABLED,
  BILLING_PLAN_LIMITS,
  DEMO_SCAN_LIMIT,
  ROUTES,
} from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import { demoAccountLinks } from "./demo-account-links";

/**
 * "Keep this report", under the demo's findings. The demo does not store what
 * it scans, so this is the one place that says so and says what an account
 * changes about it. It is for a visitor without an account: a signed-in one
 * has a dashboard to scan from, which the closing panel already offers.
 * `scanned` carries the target through sign-up, the same way the closing panel
 * does (demoAccountLinks), and `scansRemaining` is what the page last heard
 * from the demo endpoint.
 */
export function DemoKeepReport({
  scanned,
  scansRemaining,
}: {
  scanned?: string;
  scansRemaining: number | null;
}) {
  const { me } = useAuth();
  if (me?.userId) return null;
  const links = demoAccountLinks(scanned);
  const freeScans = BILLING_ENABLED ? BILLING_PLAN_LIMITS.free : 0;

  return (
    <section
      aria-labelledby="demo-keep-report"
      className="rounded-xl border border-border bg-card p-4 sm:p-5"
    >
      <h2
        id="demo-keep-report"
        className="text-base font-semibold tracking-tight text-foreground"
      >
        Keep this report
      </h2>
      <p className="mt-2 max-w-[62ch] text-sm leading-relaxed text-muted-foreground">
        The demo does not store what it scans. Create a free account, scan this
        site again from your dashboard, and that run and every one after it is
        kept in your history so you can compare them
        {freeScans > 0 ? `. Free is ${freeScans} scans a day, no card.` : "."}
      </p>
      {scansRemaining !== null && (
        <p className="mt-2 text-[13px] tabular-nums text-muted-foreground">
          Demo scans left: {scansRemaining} of {DEMO_SCAN_LIMIT}
        </p>
      )}
      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
        <Button asChild className="max-sm:h-11" data-primary-action>
          <Link href={links?.signup ?? ROUTES.SIGNUP}>
            Create a free account
          </Link>
        </Button>
        {BILLING_ENABLED && (
          <Button asChild variant="ghost" className="max-sm:h-11">
            <Link href={ROUTES.PRICING}>See the limits</Link>
          </Button>
        )}
      </div>
    </section>
  );
}
