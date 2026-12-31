import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { ScanDetailBlocks } from "@/components/scanner/scan-detail-skeleton";
import { ScanScamCheck } from "@/components/scanner/scam-verdict";
import { useScanShape } from "./scan-shape-seed";

/**
 * Mirrors the detail panel's real layout (HistoryDetailHeader, then everything
 * ScanResultDetail renders) so switching a scan in from the list doesn't gate
 * the whole page, only reflows the panel that's actually replaced once
 * loadScanDetail resolves. The list sidebar/header around it stays mounted and
 * visible throughout.
 *
 * The body below the header comes from ScanDetailBlocks, shared with
 * components/scanner/shared-scan-skeleton.tsx. The two files used to hold
 * identical copies of it and had already disagreed about how many finding rows
 * to draw.
 */
export function HistoryDetailSkeleton() {
  const th = useTranslations("history");
  // With ?finding= the page opens on the finding (IssueDetail), which has no
  // header or score blocks, so the shape is a stand-in there and names none.
  const params = useSearchParams();
  const standIn = params?.has("finding") ?? false;
  const shape = useScanShape(params?.get("scan"));
  return (
    <SkeletonRegion label={th("skeletonDetail")}>
      <div className="flex flex-col gap-4">
        {/* HistoryDetailHeader: the title row, then the 20px visibility line
            that wraps to its own row (order-last, w-full). The back control is
            a 44px touch target below sm and 28px above it, which a flat h-7
            placeholder got wrong on exactly the viewport where a 16px jump
            is most visible. */}
        <div
          data-skeleton-section="header"
          {...(standIn ? { "data-skeleton-section": undefined } : {})}
          className="flex flex-col gap-2"
        >
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2">
            <div className="flex min-w-0 items-center gap-2.5">
              <SkeletonBlock className="h-11 w-11 sm:h-7 sm:w-7" />
              {/* The URL heading is Tier B (CopyableHeading): 28px then 32px. */}
              <SkeletonBlock width={192} className="h-7 sm:h-8" />
            </div>
            {/* The wrapper takes the whole line, so the bar cannot sit
                beside the title. */}
            <div className="order-last w-full pl-[54px] sm:pl-[38px]">
              <SkeletonBlock height={20} className="w-full max-w-xs" />
            </div>
            <SkeletonBlock width={32} height={32} />
          </div>
        </div>

        {!standIn && shape?.scamCheck && (
          <ScanScamCheck check={shape.scamCheck} link="" />
        )}
        <ScanDetailBlocks standIn={standIn} shape={shape ?? undefined} />
      </div>
    </SkeletonRegion>
  );
}
