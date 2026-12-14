import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { StatCardsSkeleton } from "@/components/shared/stat-cards";

/** One grey block of the loading picture. */
function Bone({ className }: { className: string }) {
  return <SkeletonBlock className={className} />;
}

/**
 * What a result looks like while it loads: the verdict with its stat cards,
 * the tab strip and the Findings tab the result opens on, in the same order
 * and at the same widths, so nothing moves when the scan arrives. Each section
 * carries the data-skeleton-section name its loaded twin carries (verdict,
 * findings).
 *
 * Built from the skeleton primitives, whose blocks pulse only under
 * motion-safe.
 *
 * One copy for every surface that renders ScanResultDetail: the history
 * detail, the shared and host reports (through their own header skeletons)
 * and the renderer itself, which re-exports this as ScanResultSkeleton.
 */
export function ScanDetailBlocks() {
  return (
    <div className="flex flex-col gap-4">
      <div
        data-skeleton-section="verdict"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 p-4 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,24rem)] sm:gap-x-5 sm:px-[22px] sm:py-5">
          <Bone className="h-[52px] w-[52px] rounded-lg sm:h-16 sm:w-16" />
          <div className="flex min-w-0 flex-col gap-2">
            <Bone className="h-6 w-56 max-w-full" />
            <Bone className="h-4 w-full max-w-md" />
            <Bone className="h-4 w-3/5 max-w-xs" />
          </div>
          <div className="col-span-full flex flex-col gap-3 sm:col-span-1">
            <Bone className="h-1.5 w-full rounded-full" />
            <div className="grid grid-cols-5 gap-2 sm:grid-cols-[repeat(5,auto)] sm:justify-start sm:gap-x-[18px]">
              {Array.from({ length: 5 }).map((_, i) => (
                <Bone key={i} className="h-9 sm:h-5 sm:w-16" />
              ))}
            </div>
          </div>
        </div>
        <div className="border-t border-border p-4 sm:px-[22px]">
          <StatCardsSkeleton nested rows={3} />
        </div>
      </div>

      <div
        data-skeleton-tabs
        className="flex gap-1 rounded-md bg-muted p-1 sm:w-fit"
      >
        <Bone className="h-11 flex-1 sm:h-9 sm:w-28 sm:flex-none" />
        <Bone className="h-11 flex-1 sm:h-9 sm:w-20 sm:flex-none" />
        <Bone className="h-11 flex-1 sm:h-9 sm:w-20 sm:flex-none" />
      </div>

      <div
        data-skeleton-section="findings"
        className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="flex flex-wrap items-center gap-2 border-b border-border p-3">
          <Bone className="h-9 basis-full sm:flex-1 sm:basis-48" />
          <Bone className="h-9 w-40" />
          <Bone className="h-9 w-24" />
        </div>
        <div className="flex gap-1.5 overflow-hidden border-b border-border px-3 py-2.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <Bone key={i} className="h-9 w-24 shrink-0 sm:h-7" />
          ))}
        </div>
        <div className="px-4 pb-1.5 pt-3.5">
          <Bone className="h-4 w-20" />
        </div>
        <div className="divide-y divide-border border-t border-border">
          {Array.from({ length: 6 }).map((_, i) => (
            <div
              key={i}
              className="grid grid-cols-1 gap-x-4 gap-y-1.5 py-3 pl-4 pr-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
            >
              <div className="flex flex-col gap-1">
                <Bone className="h-5 w-3/4" />
                <Bone className="h-4 w-full" />
              </div>
              <Bone className="h-5 w-20 sm:w-28" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** The blocks under their own region, for the surfaces that wait on nothing else. */
export function ScanDetailSkeleton() {
  const t = useTranslations("result");
  return (
    <SkeletonRegion label={t("loadingScanResult")}>
      <ScanDetailBlocks />
    </SkeletonRegion>
  );
}
