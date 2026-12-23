"use client";

import { Fragment } from "react";
import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { CompareHeader } from "@/components/compare/compare-header";
import { getQueryParam, useQuerySeededState } from "@/lib/ui/url-state";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonRow,
  SkeletonText,
} from "@/components/shared/skeleton";
import { CompareRail } from "@/components/compare/compare-rail";
import { CompareSeverityTable } from "@/components/compare/compare-severity-table";

/** The findings panel's placeholder: New, Fixed and a few rows of each. */
const GROUP_ROWS = 3;
/** How many hosts the picker's placeholder shows. */
const HOST_ROWS = 5;
const NO_ACTIONS = {
  exportJson: () => {},
  exportCsv: () => {},
  copyLink: async () => {},
  copied: false,
};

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
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="flex min-w-0 flex-col gap-4">
          <section
            data-skeleton-section="verdict"
            className="overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="flex flex-wrap items-center gap-x-4 gap-y-3 px-4 py-4 sm:px-5">
              {/* The two count tiles and the arrow between them. */}
              <SkeletonBlock width={132} height={48} className="rounded-lg" />
              <div
                data-skeleton-varies="text"
                className="flex min-w-[220px] flex-1 items-center text-[14.5px] leading-snug sm:min-h-12"
              >
                <p className="m-0 leading-snug">
                  <b className="text-base font-semibold">
                    <SkeletonText>{t("changeMore", { count: 3 })}</SkeletonText>
                  </b>{" "}
                  <SkeletonText>{t("changeNothing")}</SkeletonText>
                </p>
              </div>
            </div>
            {/* StatSummary's grid: the total, the bar and four parts. */}
            <div className="grid grid-cols-1 items-center gap-x-5 gap-y-2.5 border-t border-border px-4 pb-3.5 pt-3 sm:grid-cols-[auto_minmax(0,1fr)] sm:px-5">
              <SkeletonBlock width={140} height={28} />
              <SkeletonBlock
                height={6}
                className="max-w-[420px] rounded-full"
              />
              <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 sm:col-start-2 sm:grid-cols-4">
                {[0, 1, 2, 3].map((i) => (
                  <SkeletonBlock key={i} width={88} height={19.5} />
                ))}
              </div>
            </div>
          </section>

          <CompareSeverityTable />

          <section
            data-skeleton-section="findings"
            data-skeleton-varies="rows"
            className="overflow-hidden rounded-xl border border-border bg-card"
          >
            {[t("groupNew"), t("groupFixed")].map((heading) => (
              <Fragment key={heading}>
                <p className="border-t border-border px-4 pb-1.5 pt-2.5 text-sm font-semibold sm:px-5">
                  <SkeletonText>{heading}</SkeletonText>
                </p>
                {Array.from({ length: GROUP_ROWS }).map((_, i) => (
                  <SkeletonRow
                    key={i}
                    lineHeight={21}
                    lines={[`${48 + ((i * 11) % 24)}%`]}
                    trailing={[48]}
                    className="px-4 py-2.5 sm:px-5"
                  />
                ))}
              </Fragment>
            ))}
            <p className="border-t border-border px-4 py-2.5 text-sm font-semibold sm:px-5">
              <SkeletonText>{t("groupUnchanged")}</SkeletonText>
            </p>
          </section>
        </div>

        {/* The rail: the two scans as bones, the actions as they are. */}
        <div inert>
          <CompareRail actions={NO_ACTIONS} onPickDifferent={() => {}} />
        </div>
      </div>
    </SkeletonRegion>
  );
}

/** The host picker's rows: the same panel and two-line rows as the list. */
export function CompareHostsSkeleton() {
  const t = useTranslations("compare");
  return (
    <SkeletonRegion label={t("hostsLoading")}>
      <div
        data-skeleton-section="hosts"
        className="divide-y divide-border/50 overflow-hidden rounded-xl border border-border bg-card"
      >
        {Array.from({ length: HOST_ROWS }).map((_, i) => (
          <SkeletonRow
            key={i}
            lineHeight={16}
            lines={["10rem", "7rem"]}
            lineGap={6}
            trailing={[16]}
            className="px-4 py-3.5"
          />
        ))}
      </div>
    </SkeletonRegion>
  );
}

/**
 * The route fallback: the page as a visitor first lands on it (title, host
 * search, host list), or the finished comparison for a link that names one.
 * The server cannot read the URL, so it draws the landing shape and a layout
 * effect swaps before paint, as the page itself does.
 */
export function CompareSkeleton() {
  const t = useTranslations("compare");
  const linked = useSearchParams()?.has("b") ?? false;
  const [deepLink] = useQuerySeededState(
    () => getQueryParam("b") !== null,
    linked,
  );
  return (
    <AppPageShell padding="py-8 sm:py-10" className="flex flex-col gap-6">
      <CompareHeader pending={deepLink} />
      {!deepLink ? (
        <div className="flex flex-col gap-6">
          <ListSearchInput
            value=""
            onChange={() => {}}
            placeholder={t("filterPlaceholder")}
            label={t("filterLabel")}
            className="max-w-sm flex-none"
            disabled
          />
          <CompareHostsSkeleton />
        </div>
      ) : (
        <CompareDataSkeleton />
      )}
    </AppPageShell>
  );
}
