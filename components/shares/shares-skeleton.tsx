import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";

const ROW_COUNT = 5;

/**
 * A picture of what arrives, section for section with the loaded page
 * (data-skeleton-section on both): the summary, the filters and the table. The
 * measurements are the real ones: a 28px total beside a 6px bar and a legend,
 * a 40px search field, a 36px grade tile on a 64px row.
 */
function SummarySkeleton() {
  return (
    <div
      data-skeleton-section="summary"
      className="grid grid-cols-1 items-center gap-x-5 gap-y-2.5 border-b border-border px-1 pb-4 pt-3.5 sm:[grid-template-columns:auto_minmax(0,1fr)]"
    >
      <SkeletonBlock width={112} height={28} />
      <SkeletonBlock height={6} className="max-w-[420px] rounded-full" />
      <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:col-start-2 sm:grid-cols-4">
        <SkeletonBlock width={72} height={20} />
        <SkeletonBlock width={104} height={20} />
        <SkeletonBlock width={88} height={20} />
      </div>
    </div>
  );
}

function FiltersSkeleton() {
  return (
    <div
      data-skeleton-section="filters"
      className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center"
    >
      <SkeletonBlock height={40} className="min-w-[12rem] flex-1" />
      <div className="flex flex-wrap items-center gap-2">
        <SkeletonBlock width={128} height={40} />
        <SkeletonBlock width={144} height={40} />
      </div>
    </div>
  );
}

/** SharesRow's own grid tracks, so the columns land where the real ones do. */
function RowSkeleton() {
  return (
    <div className="grid max-sm:[grid-template-columns:36px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 py-3 pl-4 pr-3 sm:grid-cols-[36px_minmax(0,1fr)_130px_76px] sm:gap-3 sm:gap-y-0.5 sm:py-3.5 sm:pr-4 lg:grid-cols-[36px_minmax(0,1fr)_190px_110px_150px_76px]">
      <SkeletonBlock
        width={36}
        height={36}
        className="sm:col-start-1 sm:row-span-2 sm:row-start-1 lg:row-span-1"
      />
      <div className="flex min-w-0 flex-col sm:col-start-2 sm:row-start-1">
        <SkeletonBlock width="55%" height={20} />
        <SkeletonBlock width="30%" height={16} className="mt-0.5" />
      </div>
      <div className="flex justify-end gap-0.5 max-sm:col-start-3 max-sm:row-start-1 max-sm:self-start sm:col-start-4 sm:row-span-2 sm:row-start-1 lg:col-start-6 lg:row-span-1">
        <SkeletonBlock width={32} height={32} className="max-sm:size-11" />
        <SkeletonBlock width={32} height={32} className="max-sm:size-11" />
      </div>
      <SkeletonBlock
        width={96}
        height={20}
        className="max-sm:col-start-2 sm:col-start-2 sm:row-start-2 lg:col-start-3 lg:row-start-1"
      />
      <div className="flex items-center gap-3 max-sm:col-start-2 sm:contents">
        <SkeletonBlock
          width={96}
          height={20}
          className="sm:hidden lg:block lg:col-start-4 lg:row-start-1"
        />
        <SkeletonBlock
          width={132}
          height={28}
          className="max-sm:h-11 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center lg:col-start-5 lg:row-span-1"
        />
      </div>
    </div>
  );
}

function TableSkeleton() {
  return (
    <div
      data-skeleton-section="table"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="hidden grid-cols-[36px_minmax(0,1fr)_130px_76px] gap-3 border-b border-border px-4 py-2 sm:grid lg:grid-cols-[36px_minmax(0,1fr)_190px_110px_150px_76px]">
        <span />
        <SkeletonBlock width={48} height={16} />
        <SkeletonBlock width={48} height={16} className="hidden lg:block" />
        <SkeletonBlock width={56} height={16} className="hidden lg:block" />
        <SkeletonBlock width={48} height={16} />
      </div>
      <div className="divide-y divide-border">
        {Array.from({ length: ROW_COUNT }).map((_, i) => (
          <RowSkeleton key={i} />
        ))}
      </div>
    </div>
  );
}

/**
 * Two exports over one shape. app/shares/loading.tsx renders before the page
 * component exists, so it needs the title block too; the page's own loading
 * branch renders while that block is already on screen.
 */
export function SharesDataSkeleton() {
  return (
    <SkeletonRegion label="Loading your shared reports">
      <div className="flex flex-col gap-5">
        <SummarySkeleton />
        <FiltersSkeleton />
        <TableSkeleton />
      </div>
    </SkeletonRegion>
  );
}

export function SharesSkeleton() {
  return (
    <AppPageShell className="flex flex-col gap-5">
      {/* The title block is static on the real page. Here it is bars, because
          the page component has not mounted. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 pb-2 pt-2 sm:pt-4">
        <div className="min-w-0 space-y-2">
          <SkeletonBlock width={176} height={32} />
          <SkeletonBlock width="100%" height={20} className="max-w-2xl" />
        </div>
        <SkeletonBlock width={176} height={40} className="shrink-0" />
      </div>
      <SharesDataSkeleton />
    </AppPageShell>
  );
}
