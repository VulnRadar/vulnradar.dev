import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { StatSummarySkeleton } from "@/components/shared/stat-summary";
import { HistoryViewTabs } from "@/components/history/history-view-tabs";

const ROW_COUNT = 6;

/**
 * The table of AssetsTable: the column-header band (sm and up) and rows that
 * stack into a host line over a verdict, a findings line and a time on a
 * phone, then become the four-track grid. The band and the 3px rail are the
 * real ones; `sm:grid-cols-[1fr_110px_1fr_110px]` is what sizes the tracks.
 */
function AssetsTableSkeleton() {
  return (
    <div
      data-skeleton-section="table"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <div className="hidden grid-cols-[1fr_110px_1fr_110px] gap-4 border-b border-border bg-muted/30 px-4 py-2.5 sm:grid">
        <SkeletonBlock width={32} height={16} />
        <SkeletonBlock width={40} height={16} />
        <SkeletonBlock width={56} height={16} />
        <SkeletonBlock width={72} height={16} className="justify-self-end" />
      </div>
      <div className="divide-y divide-border">
        {Array.from({ length: ROW_COUNT }, (_, i) => (
          <div
            key={i}
            className="flex flex-col gap-2.5 border-l-2 border-transparent py-3.5 pl-4 pr-4 sm:grid sm:grid-cols-[1fr_110px_1fr_110px] sm:items-center sm:gap-4"
          >
            <div className="min-w-0">
              <SkeletonBlock width="55%" height={20} />
              <SkeletonBlock width={64} height={17} className="mt-px" />
            </div>
            <SkeletonBlock width={56} height={16} />
            <div className="flex items-center gap-1">
              <SkeletonBlock width={36} height={20} />
              <SkeletonBlock width={36} height={20} />
            </div>
            <SkeletonBlock
              width={72}
              height={17}
              className="sm:justify-self-end"
            />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Two exports over one shape, because a skeleton has two callers that want
 * opposite things: app/assets/loading.tsx renders before the page exists, so it
 * needs the shell around it, while the page's own loading branch renders with
 * that chrome already on screen and must not redraw it. The shape is written
 * once, so the two cannot drift.
 */
export function AssetsDataSkeleton() {
  const t = useTranslations("loading");
  return (
    <SkeletonRegion label={t("hosts")}>
      <div className="flex flex-col gap-5">
        {/* AssetsStats is a StatSummary of three parts (clean, caution, exploitable). */}
        <div data-skeleton-section="summary">
          <StatSummarySkeleton parts={3} />
        </div>
        {/* ListSearchInput: h-10, there as soon as the account has a host. */}
        <div data-skeleton-section="search">
          <SkeletonBlock height={40} className="w-full" />
        </div>
        <AssetsTableSkeleton />
      </div>
    </SkeletonRegion>
  );
}

export function AssetsSkeleton() {
  return (
    <AppPageShell className="flex flex-col gap-5">
      {/* The h1 (28px, 32px from sm) over its 20px sentence: the words depend
          on the scope and the count, so they are drawn, not written. */}
      <div className="pb-1">
        <SkeletonBlock width={96} className="h-7 sm:h-8" />
        <SkeletonBlock width={288} height={20} className="mt-1" />
      </div>
      {/* The tab strip needs no data, so it is the real one: its absence is
          what once shoved the table down on load. */}
      <HistoryViewTabs />
      {/* The scope toggle is the same h-10 on every load. */}
      <SkeletonBlock width={192} height={40} />
      <AssetsDataSkeleton />
    </AppPageShell>
  );
}
