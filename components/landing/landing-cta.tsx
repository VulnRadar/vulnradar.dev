"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { LayoutDashboard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { BILLING_ENABLED, ROUTES } from "@/lib/config/client-constants";
import { useAuth } from "@/components/providers/auth-provider";
import { useClientConfig } from "@/lib/hooks/use-client-config";

interface LandingCtaProps {
  freeScansPerDay: number;
}

export function LandingCta({ freeScansPerDay }: LandingCtaProps) {
  const t = useTranslations("landing");
  const { me } = useAuth();
  // Read without `loaded`: the pre-fetch value is the build-time FEATURES
  // default, so a correctly configured deployment never sees this block change.
  const { featureDemoMode } = useClientConfig();
  const isLoggedIn = !!me?.userId;

  return (
    <section className="tile-alt">
      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-8 sm:py-20">
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1fr)_auto] gap-8 lg:gap-12 items-center">
          {isLoggedIn ? (
            <>
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3 text-balance">
                  {t("cta.signedInHeading")}
                </h2>
                <p className="text-muted-foreground leading-relaxed max-w-xl">
                  {t("cta.signedInBody")}
                </p>
              </div>
              <Button
                asChild
                size="lg"
                shape="pill"
                className="h-11 px-6 gap-2 shrink-0"
              >
                <Link href={ROUTES.DASHBOARD}>
                  <LayoutDashboard className="h-4 w-4" />
                  {t("cta.goDashboard")}
                </Link>
              </Button>
            </>
          ) : (
            <>
              <div>
                <h2 className="text-2xl sm:text-3xl font-semibold tracking-tight mb-3 text-balance">
                  {t("cta.heading")}
                </h2>
                <p className="text-muted-foreground leading-relaxed max-w-xl">
                  {t(
                    BILLING_ENABLED
                      ? featureDemoMode
                        ? "cta.bodyBillingDemo"
                        : "cta.bodyBilling"
                      : featureDemoMode
                        ? "cta.bodyNoBillingDemo"
                        : "cta.bodyNoBilling",
                    { scans: freeScansPerDay },
                  )}
                </p>
              </div>
              <div className="flex flex-col sm:flex-row lg:flex-col gap-3 shrink-0">
                <Button
                  asChild
                  size="lg"
                  shape="pill"
                  className="h-11 px-6 gap-2"
                >
                  <Link href={ROUTES.SIGNUP}>{t("cta.createAccount")}</Link>
                </Button>
                {featureDemoMode && (
                  <Button
                    asChild
                    size="lg"
                    shape="pill"
                    variant="outline"
                    className="h-11 px-6"
                  >
                    <Link href={ROUTES.DEMO}>{t("cta.tryDemo")}</Link>
                  </Button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
