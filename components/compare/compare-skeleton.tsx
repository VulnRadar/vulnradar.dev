import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonRow,
} from "@/components/shared/skeleton";
import { Skeleton } from "@/components/ui/skeleton";

/** The findings panel's placeholder rows: New, Fixed and a few of each. */
const FINDING_ROWS = 6;
/** The severity table has one row per level. */
const SEVERITY_ROWS = 5;

/**
 * A picture of a finished comparison: the verdict panel, the severity table,
 * the findings panel and the right rail, in the same order and at the same
 * widths and row heights as the loaded diff, so nothing moves when it
 * arrives. Each block carries the data-skeleton-section name its loaded twin
 * does (compare-verdict, compare-severity-table, compare-findings-list,
 * compare-rail).
 *
 * Only the region that waits for data. The page's title and actions are
 * static and stay on screen, so they are not drawn here.
 */
export function CompareDataSkeleton() {
  const t = useTranslations("compare");
  return (
    <SkeletonRegion label={t("skeletonLabel")}>
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section
            data-skeleton-section="verdict"
            className="overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="flex items-center gap-4 px-4 py-4 sm:px-5">
              <SkeletonBlock width={110} height={48} className="rounded-lg" />
              <SkeletonBlock width="55%" height={18} />
            </div>
            <div className="grid gap-2.5 border-t border-border px-4 pb-3.5 pt-3 sm:px-5">
              <SkeletonBlock width="30%" height={20} />
              <SkeletonBlock width="100%" height={6} className="rounded-full" />
              <SkeletonBlock width="70%" height={18} />
            </div>
          </section>

          <section
            data-skeleton-section="severity"
            className="overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="border-b border-border px-4 py-3 sm:px-5">
              <SkeletonBlock width={160} height={22} />
            </div>
            <div className="divide-y divide-transparent py-1">
              {Array.from({ length: SEVERITY_ROWS }).map((_, i) => (
                <SkeletonRow
                  key={i}
                  lineHeight={14}
                  lines={["60%"]}
                  className="px-4 py-2.5 sm:px-5"
                />
              ))}
            </div>
          </section>

          <section
            data-skeleton-section="findings"
            className="overflow-hidden rounded-xl border border-border bg-card"
          >
            {Array.from({ length: FINDING_ROWS }).map((_, i) => (
              <SkeletonRow
                key={i}
                lineHeight={16}
                lines={[`${48 + ((i * 11) % 24)}%`]}
                trailing={[56]}
                className="px-4 py-2.5 sm:px-5"
              />
            ))}
          </section>
        </div>

        <aside
          data-skeleton-section="rail"
          className="grid content-start gap-2.5 rounded-xl border border-border bg-card px-4 py-4 sm:px-5"
        >
          <SkeletonBlock width="40%" height={20} />
          <SkeletonBlock width="100%" height={16} />
          <SkeletonBlock width="100%" height={16} />
        </aside>
      </div>
    </SkeletonRegion>
  );
}

export function CompareSkeleton() {
  return (
    <AppPageShell padding="py-8 sm:py-10" className="flex flex-col gap-8">
      <div className="max-w-2xl space-y-2.5">
        {/* h-7 rising to h-8: the h1 is text-xl sm:text-2xl, and a flat h-8
            bar overstated it by 4px on a phone. */}
        <Skeleton className="h-7 sm:h-8 w-40" />
        <Skeleton className="h-4 w-full" />
        <Skeleton className="h-4 w-2/3" />
      </div>

      <CompareDataSkeleton />
    </AppPageShell>
  );
}
