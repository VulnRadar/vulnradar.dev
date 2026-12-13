import { SkeletonBlock, SkeletonStatCell } from "@/components/shared/skeleton";

/**
 * The page-opening summary of HistoryStats: the host total, the 6px bar and
 * the legend, in the same grid and padding, so the filters below do not move
 * when the numbers arrive. 28px is the total at text-lg, 20px a 13px legend.
 */
export function HistoryStatsSkeleton() {
  return (
    <div data-skeleton-section="stats">
      <div className="grid grid-cols-1 items-center gap-x-5 gap-y-2.5 border-b border-border px-1 pb-4 pt-3.5 sm:grid-cols-[auto_minmax(0,1fr)]">
        <SkeletonBlock width={72} height={28} />
        <SkeletonBlock height={6} className="max-w-[420px] rounded-full" />
        <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:col-start-2 sm:grid-cols-4">
          <SkeletonStatCell
            valueWidth={28}
            labelWidth={96}
            valueHeight={20}
            labelHeight={20}
            className="sm:flex-row"
          />
          <SkeletonStatCell
            valueWidth={28}
            labelWidth={80}
            valueHeight={20}
            labelHeight={20}
            className="sm:flex-row"
          />
          <SkeletonStatCell
            valueWidth={32}
            labelWidth={88}
            valueHeight={20}
            labelHeight={20}
            className="sm:flex-row"
          />
        </div>
      </div>
    </div>
  );
}
