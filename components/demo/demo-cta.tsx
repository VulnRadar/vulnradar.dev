"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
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
  const t = useTranslations("demo");
  const { me } = useAuth();
  const isLoggedIn = !!me?.userId;
  const links = demoAccountLinks(scanned);

  return (
    <section className="mx-auto max-w-6xl px-4 pb-12 sm:px-6 sm:pb-14">
      <div className="flex flex-col gap-5 rounded-xl border border-border bg-card p-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:px-[22px]">
        <div className="min-w-0 max-w-2xl">
          <h2 className="text-lg font-semibold tracking-tight text-foreground text-balance">
            {isLoggedIn ? t("ctaOwnTitle") : t("ctaTryTitle")}
          </h2>
          <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
            {isLoggedIn
              ? t("ctaOwnBody")
              : links
                ? t("keepResult", { host: links.host })
                : t("ctaAnonBody")}
          </p>
        </div>
        <div className="flex flex-col gap-2.5 sm:flex-row sm:shrink-0">
          {onScanAgain && (
            <Button variant="outline" onClick={onScanAgain}>
              {t("runAgain")}
            </Button>
          )}
          {isLoggedIn ? (
            <Button asChild className="gap-2 max-sm:h-11" data-primary-action>
              <Link href={links?.dashboard ?? ROUTES.DASHBOARD}>
                <LayoutDashboard className="h-4 w-4" aria-hidden="true" />
                {links ? t("scanHost", { host: links.host }) : t("goDashboard")}
              </Link>
            </Button>
          ) : (
            <>
              <Button asChild className="gap-2 max-sm:h-11" data-primary-action>
                <Link href={links?.signup ?? ROUTES.SIGNUP}>
                  {t("createAccount")}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </Button>
              {BILLING_ENABLED && (
                <Button asChild variant="outline">
                  <Link href={ROUTES.PRICING}>{t("seeLimits")}</Link>
                </Button>
              )}
            </>
          )}
        </div>
      </div>
    </section>
  );
}
