import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import { PlanChangeNotice } from "@/components/billing/plan-change-notice";
import { ScanHero } from "@/components/scanner/scan-hero";
import { DashboardPanelsSkeleton } from "@/components/scanner/dashboard";
import { SCAN_AUTH } from "@/lib/config/client-constants";

const MODE_TAB_COUNT = 3;

/**
 * Mirrors DashboardContent's idle-state layout (hero, scan form, recent
 * activity). Everything this page shows is behind the same Suspense boundary
 * (DashboardContent reads useSearchParams), so unlike /assets or /repos there
 * is no static chrome to hoist out: the whole body is the waiting region.
 * The panels reuse DashboardPanelsSkeleton, the picture the Dashboard panel
 * itself shows while it fetches its own data, inside this one region, so
 * nothing reflows once that panel mounts and a screen reader hears one
 * "Loading" rather than two.
 *
 * The scan-form card is drawn row by row as the form draws it: the field and
 * Scan, the target type and its hint, the mode switch beside the Options
 * button, the mode's one line, and the sign-in disclosure when that feature is
 * on. It is rounded-xl, not rounded-md: the card is a panel.
 */
export function DashboardDataSkeleton() {
  const t = useTranslations("loading");
  const ts = useTranslations("scan");
  const tf = useTranslations("scanForm");
  return (
    <SkeletonRegion label={t("scanner")}>
      {/* The hero needs no data, so it is the real one. */}
      <div data-skeleton-section="hero">
        <ScanHero />
      </div>
      {/* The layout already knows whether this account gets the notice. */}
      <PlanChangeNotice className="mb-4" />

      {/* ScanForm: the address field and Scan, the target type and its hint,
          then the mode switch with the Options button on one row, then the
          one-line description of the selected mode. The options themselves
          are behind the button, so nothing else is drawn until someone opens
          it. */}
      <div
        data-skeleton-section="scan-form"
        className="rounded-xl border border-border bg-card p-3 sm:p-4"
      >
        <div className="flex flex-col gap-2 sm:flex-row">
          <SkeletonBlock height={44} className="sm:flex-1" />
          <SkeletonBlock height={44} className="w-full sm:w-28" />
        </div>
        <div className="mt-3">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
            <span className="text-xs">
              <SkeletonText>{tf("targetTypeLabel")}</SkeletonText>
            </span>
            <SkeletonBlock width={176} className="h-11 sm:h-9" />
          </div>
          <p className="mt-1 text-xs leading-snug">
            <SkeletonText>{tf("targetTypeHint")}</SkeletonText>
          </p>
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-muted/70 p-[3px]">
            {Array.from({ length: MODE_TAB_COUNT }).map((_, i) => (
              <SkeletonBlock key={i} width={64} className="h-10 sm:h-8" />
            ))}
          </div>
          <SkeletonBlock width={112} className="h-11 sm:h-9" />
        </div>
        <p className="mt-2.5 text-sm">
          <SkeletonText>{ts("modeQuickHint")}</SkeletonText>
        </p>
        {SCAN_AUTH.ENABLED && (
          <SkeletonBlock height={42} className="mt-3 w-full rounded-xl" />
        )}
      </div>

      <DashboardPanelsSkeleton />
    </SkeletonRegion>
  );
}

/**
 * The same shape inside the app chrome, for app/dashboard/loading.tsx, which
 * runs before the page component exists and so has no Header to keep.
 * `pb-16` and no top padding is the page's own measurement: the hero above
 * carries the top spacing itself.
 */
export function DashboardRouteSkeleton() {
  return (
    <AppPageShell padding="pb-16">
      <DashboardDataSkeleton />
    </AppPageShell>
  );
}
