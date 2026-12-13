"use client";

import { useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { PowerOff } from "lucide-react";
import { Header } from "@/components/scanner/header";
import { cn } from "@/lib/ui/utils";
import { AppFooter } from "@/components/scanner/footer";
import { TAB_BAR_CLEARANCE } from "@/components/shared/app-nav";
import { HistoryViewTabs } from "@/components/history/history-view-tabs";
import { DomainsSection } from "@/components/profile/tabs/developer/domains-section";
import { InlineAlert } from "@/components/shared/inline-alert";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { useClientConfig } from "@/lib/hooks/use-client-config";

/**
 * First-class attack-surface view: the caller's verified-domain portfolio. The
 * domain-verification backend (app/api/v3/domains, lib/domains) and its
 * management UI (DomainsSection) already existed but were buried in the profile
 * Developer tab; this surfaces them as their own tab alongside History / Assets
 * / Public Scans, since "the domains you own and monitor" is a distinct,
 * portfolio-level view of your attack surface, not a per-scan one.
 */
export default function AttackSurfacePage() {
  const t = useTranslations("attackSurface");
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // `loaded` here, unlike the landing entry points: DomainsSection already
  // loads behind its own placeholder, so gating costs no extra shift and the
  // disabled state never flashes where verification is on.
  const { featureDomainVerification, loaded } = useClientConfig();

  // The same timings as the profile page, which this section also lives on:
  // without them a banner stayed up until something else replaced it.
  useEffect(() => {
    if (!success) return;
    const t = setTimeout(() => setSuccess(null), 5000);
    return () => clearTimeout(t);
  }, [success]);

  useEffect(() => {
    if (!error) return;
    const t = setTimeout(() => setError(null), 8000);
    return () => clearTimeout(t);
  }, [error]);

  return (
    <div
      className={cn(
        "flex min-h-screen flex-col bg-background",
        TAB_BAR_CLEARANCE,
      )}
    >
      <Header />
      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto w-full max-w-6xl flex-1 px-4 py-8 sm:px-6"
      >
        <div className="mb-6">
          {/* Tier B page H1: the scale used by every in-app working page
              (history, assets, shares, repos, public scans, profile), where
              the title sits above a dense table and must not eat the fold. */}
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
              {t("title")}
            </h1>
            <InfoHint label={t("aboutLabel")} size="lg">
              <span className="block">{t("aboutVerify")}</span>
              <span className="mt-2 block">{t("aboutSay")}</span>
            </InfoHint>
          </div>
          <p className="mt-2 max-w-2xl text-sm leading-relaxed text-muted-foreground">
            {t("subtitle")}
          </p>
        </div>

        <HistoryViewTabs />

        <div className="mt-6 space-y-3">
          {error && <InlineAlert tone="error">{error}</InlineAlert>}
          {success && <InlineAlert tone="success">{success}</InlineAlert>}
          {loaded && !featureDomainVerification ? (
            <EmptyState
              icon={PowerOff}
              title={t("offTitle")}
              description={t("offDescription")}
            />
          ) : (
            <DomainsSection setError={setError} setSuccess={setSuccess} />
          )}
        </div>
      </main>
      <AppFooter />
    </div>
  );
}
