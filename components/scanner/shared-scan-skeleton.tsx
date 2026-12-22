import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { ScanDetailBlocks } from "@/components/scanner/scan-detail-skeleton";

/**
 * Mirrors SharedScanPage's (and HostReportPage's, app/host/[hostname]) real
 * layout, section for section: the head (components/host/report-head.tsx), then
 * whatever ScanResultDetail renders, which is ScanDetailBlocks' job, then the
 * sign-up band the loaded page ends with. The head is the back button, a
 * heading over a line of text, and three actions that wrap to their own row
 * below sm, at the loaded sizes.
 */
export function SharedScanSkeleton({
  trend = false,
}: {
  /** The host report draws its risk score chart under the verdict. */
  trend?: boolean;
}) {
  const t = useTranslations("result");
  return (
    <SkeletonRegion label={t("loadingReport")}>
      <div className="flex flex-col gap-5">
        <div
          data-skeleton-section="head"
          className="flex flex-wrap items-center gap-x-2.5 gap-y-2 sm:flex-nowrap sm:gap-3.5"
        >
          <SkeletonBlock className="size-9 max-sm:size-11" />
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <SkeletonBlock width="60%" height={32} className="max-w-[18rem]" />
            <SkeletonBlock width="80%" height={16} className="max-w-lg" />
          </div>
          <div className="flex shrink-0 items-center gap-2 max-sm:w-full max-sm:justify-end">
            <SkeletonBlock className="h-9 w-[104px] max-sm:h-11" />
            <SkeletonBlock className="h-9 w-[116px] rounded-full max-sm:h-11" />
            <SkeletonBlock className="size-9 max-sm:size-11" />
          </div>
        </div>

        <ScanDetailBlocks
          afterSummary={
            trend && (
              <SkeletonBlock width="100%" height={180} className="rounded-xl" />
            )
          }
        />

        {/* The sign-up band the loaded page ends with. */}
        <div data-skeleton-section="cta">
          <SkeletonBlock height={110} className="w-full rounded-xl" />
        </div>
      </div>
    </SkeletonRegion>
  );
}
