import { Skeleton } from "@/components/ui/skeleton";

/** One grey block of the loading picture. */
function Bone({ className }: { className: string }) {
  return <Skeleton className={className} />;
}

/**
 * What a result looks like while it loads: the same three parts as the loaded
 * renderer, in the same order and at the same widths, so nothing moves when
 * the scan arrives. Each section carries the data-skeleton-section name its
 * loaded twin carries (verdict, findings, rail).
 *
 * Built from the existing Skeleton block, which already drops its pulse under
 * prefers-reduced-motion.
 *
 * One copy for every surface that renders ScanResultDetail: the history
 * detail, the shared and host reports (through their own header skeletons)
 * and the renderer itself, which re-exports this as ScanResultSkeleton.
 */
export function ScanDetailSkeleton() {
  return (
    <div role="status" aria-busy="true" className="flex flex-col gap-4">
      <span className="sr-only">Loading scan result</span>

      <div
        data-skeleton-section="verdict"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-4 gap-y-4 p-4 sm:grid-cols-[auto_minmax(0,1fr)_minmax(0,24rem)] sm:gap-x-5 sm:px-[22px] sm:py-5">
          <div className="flex flex-col items-center gap-0.5">
            <Bone className="h-[52px] w-[52px] rounded-lg sm:h-16 sm:w-16" />
            <Bone className="h-6 w-6 rounded-full" />
          </div>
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
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-border px-4 py-3 sm:px-[22px]">
          {["w-16", "w-28", "w-24", "w-20"].map((w) => (
            <Bone key={w} className={`h-4 ${w}`} />
          ))}
        </div>
      </div>

      <div className="flex gap-1 rounded-xl border border-border bg-card p-1 lg:hidden">
        <Bone className="h-11 flex-1" />
        <Bone className="h-11 flex-1" />
        <Bone className="h-11 flex-1" />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem] lg:items-start lg:gap-6">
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

        <div
          data-skeleton-section="rail"
          className="min-w-0 overflow-hidden rounded-xl border border-border bg-card max-lg:hidden"
        >
          <div className="px-4 py-4">
            <Bone className="mb-3 h-5 w-20" />
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="flex justify-between gap-4 py-2.5">
                <Bone className="h-4 w-16" />
                <Bone className="h-4 w-24" />
              </div>
            ))}
          </div>
          <div className="border-t border-border pt-4">
            <Bone className="mx-4 mb-2 h-5 w-14" />
            <div className="divide-y divide-border/50 border-t border-border/50">
              {Array.from({ length: 7 }).map((_, i) => (
                <div key={i} className="h-[46px] px-4 py-3">
                  <Bone className="h-5 w-full" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
