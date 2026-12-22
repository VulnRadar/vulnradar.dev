"use client";

import { useTranslations } from "next-intl";
import { InfoHint } from "@/components/shared/info-hint";
import { useFormatters } from "@/lib/i18n/hooks";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import { SHARE_QUERY_DEFAULTS, SharesFilters } from "./shares-filters";
import { StatSummarySkeleton } from "@/components/shared/stat-summary";

const ROW_COUNT = 5;

/**
 * A picture of what arrives, section for section with the loaded page
 * (data-skeleton-section on both): the summary, the filters and the table. The
 * measurements are the real ones: a 28px total beside a 6px bar and a legend,
 * a 40px search field, a 36px grade tile on a 64px row.
 */
function SummarySkeleton() {
  return (
    <div data-skeleton-section="summary">
      <StatSummarySkeleton />
    </div>
  );
}

/** The filter row needs no data, so it is the real one, switched off. */
function FiltersSkeleton() {
  return (
    <div data-skeleton-section="filters" inert>
      <SharesFilters query={SHARE_QUERY_DEFAULTS} onChange={() => {}} />
    </div>
  );
}

/** SharesRow's own grid tracks, so the columns land where the real ones do. */
function RowSkeleton() {
  const date = useFormatters().dateTime(new Date(2026, 0, 10, 22));
  return (
    <div className="grid max-sm:[grid-template-columns:36px_minmax(0,1fr)_auto] items-center gap-x-2.5 gap-y-1.5 py-3 pl-4 pr-3 sm:grid-cols-[36px_minmax(0,1fr)_130px_76px] sm:gap-3 sm:gap-y-0.5 sm:py-3.5 sm:pr-4 lg:grid-cols-[36px_minmax(0,1fr)_190px_110px_150px_76px]">
      <SkeletonBlock
        width={36}
        height={36}
        className="sm:col-start-1 sm:row-span-2 sm:row-start-1 lg:row-span-1"
      />
      <div className="flex min-w-0 flex-col sm:col-start-2 sm:row-start-1">
        <SkeletonBlock width="55%" height={20} />
        <SkeletonBlock width="30%" height={16} />
      </div>
      <div className="flex justify-end gap-0.5 max-sm:col-start-3 max-sm:row-start-1 max-sm:self-start sm:col-start-4 sm:row-span-2 sm:row-start-1 lg:col-start-6 lg:row-span-1">
        <SkeletonBlock className="size-8 max-sm:size-11" />
        <SkeletonBlock className="size-8 max-sm:size-11" />
      </div>
      <SkeletonBlock
        width={96}
        height={20}
        className="max-sm:col-start-2 sm:col-start-2 sm:row-start-2 lg:col-start-3 lg:row-start-1"
      />
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 max-sm:col-start-2 sm:contents">
        {/* A real date's length, so it wraps under the button alike. */}
        <span className="whitespace-nowrap text-[12.5px] sm:hidden lg:block lg:col-start-4 lg:row-start-1 lg:text-sm">
          <SkeletonText>{date}</SkeletonText>
        </span>
        <SkeletonBlock className="h-7 w-[132px] max-sm:h-11 sm:col-start-3 sm:row-span-2 sm:row-start-1 sm:self-center lg:col-start-5 lg:row-span-1" />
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
  const t = useTranslations("shares");
  return (
    <SkeletonRegion label={t("skeletonLabel")}>
      <div className="flex flex-col gap-5">
        <SummarySkeleton />
        <FiltersSkeleton />
        <TableSkeleton />
      </div>
    </SkeletonRegion>
  );
}

export function SharesSkeleton() {
  const t = useTranslations("shares");
  return (
    <AppPageShell className="flex flex-col gap-5">
      {/* The title block needs no data. The button depends on the list, so it
          alone is a bar. */}
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3 pb-2 pt-2 sm:pt-4">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
              {t("title")}
            </h1>
            <InfoHint label={t("hintLabel")} size="md">
              {t("hintBody")}
            </InfoHint>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{t("subtitle")}</p>
        </div>
        <SkeletonBlock className="h-10 w-44 shrink-0 max-sm:h-11 max-sm:w-full" />
      </div>
      <SharesDataSkeleton />
    </AppPageShell>
  );
}
