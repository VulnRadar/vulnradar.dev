import { Skeleton } from "@/components/ui/skeleton";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonRegion } from "@/components/shared/skeleton-shapes";
import { DashboardSkeleton as ScanDashboardSkeleton } from "@/components/scanner/dashboard";
import { SCAN_AUTH } from "@/lib/config/client-constants";

const MODE_TAB_COUNT = 3;

/**
 * Mirrors DashboardContent's idle-state layout (hero, scan form, recent
 * activity). Everything this page shows is behind the same Suspense boundary
 * (DashboardContent reads useSearchParams), so unlike /assets or /repos there
 * is no static chrome to hoist out: the whole body is the waiting region.
 * The recent-activity portion reuses ScanDashboardSkeleton, the same skeleton
 * the Dashboard panel itself shows while it fetches its own data, so nothing
 * reflows once that panel mounts.
 *
 * The scan-form card is drawn row by row as the form draws it: the field and
 * Scan, the mode switch beside the Options button, the mode's one line, and
 * the sign-in disclosure when that feature is on. It is rounded-xl, not
 * rounded-md: the card is a panel.
 *
 * `block` overrides SkeletonRegion's default flex column: the real main is a
 * plain block box, and a gap-5 between these three would space them where the
 * page has nothing.
 */
export function DashboardDataSkeleton() {
  return (
    <SkeletonRegion label="Loading scanner" className="block">
      <div className="pt-8 pb-5 sm:pt-10">
        <Skeleton className="h-7 w-40 sm:h-8" />
        {/* ScanHero's subtitle wraps to two lines at every width where
            max-w-2xl applies, so one bar was a line short. */}
        <div className="mt-1.5 max-w-2xl space-y-1.5">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      </div>

      {/* ScanForm: the address field and Scan, then the mode switch with the
          Options button on one row, then the one-line description of the
          selected mode. The options themselves are behind the button, so
          nothing else is drawn until someone opens it. */}
      <div className="rounded-xl border border-border bg-card p-3 sm:p-4">
        <div className="flex flex-col gap-2 sm:flex-row">
          <Skeleton className="h-11 flex-1 rounded-md" />
          <Skeleton className="h-11 w-full rounded-md sm:w-28" />
        </div>
        <div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <div className="inline-flex items-center gap-0.5 rounded-lg bg-muted/70 p-[3px]">
            {Array.from({ length: MODE_TAB_COUNT }).map((_, i) => (
              <Skeleton key={i} className="h-10 w-16 rounded-md sm:h-8" />
            ))}
          </div>
          <Skeleton className="h-11 w-28 rounded-md sm:h-9" />
        </div>
        <Skeleton className="mt-2.5 h-5 w-3/4 max-w-md" />
        {SCAN_AUTH.ENABLED && (
          <Skeleton className="mt-3 h-11 w-full rounded-xl" />
        )}
      </div>

      <ScanDashboardSkeleton />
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
