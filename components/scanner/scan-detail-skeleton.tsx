import { useTranslations } from "next-intl";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import { StatSummaryStripSkeleton } from "@/components/shared/stat-summary";
import { SEVERITY_ORDER } from "@/lib/config/client-constants";
import { useSeverityLabel } from "@/lib/i18n/severity-hooks";
import type { ScanShape } from "@/lib/history/scan-shape";
import { cn } from "@/lib/ui/utils";
import type { CSSProperties, ReactNode } from "react";
import { fixFirstLine } from "./fix-first";
import { useCheckText } from "./use-check-text";

/** One grey block of the loading picture. */
function Bone({ className }: { className: string }) {
  return <SkeletonBlock className={className} />;
}

/** A finished scan of a site with findings, while the real one is not known. */
const USUAL_SCAN: Omit<ScanShape, "id"> = {
  rating: "caution",
  fixFirst: ["0000 ".repeat(7)],
  counts: {},
  readings: 6,
  target: true,
};

/** The verdict's sentences, by the rating that picks them (ScanSummary). */
const VERDICT_KEYS = {
  partial: ["verdictPartialHeadline", "verdictPartialDetail"],
  clean: ["verdictCleanHeadline", "verdictCleanDetail"],
  safe: ["verdictSafeHeadline", "verdictSafeDetail"],
  caution: ["verdictCautionHeadline", "verdictCautionDetail"],
  unsafe: ["verdictUnsafeHeadline", "verdictUnsafeDetail"],
} as const;

/**
 * What a result looks like while it loads: the verdict card with its readings row,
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
export function ScanDetailBlocks({
  afterSummary,
  standIn = false,
  shape = USUAL_SCAN,
}: {
  /** Whatever the surface draws between the verdict and the tabs. */
  afterSummary?: ReactNode;
  /** Draw the shape but name no section: the page opens on something else. */
  standIn?: boolean;
  /** What the server already knows of this scan. */
  shape?: Omit<ScanShape, "id">;
} = {}) {
  const t = useTranslations("result");
  const severityLabel = useSeverityLabel();
  const [headline, detail] = VERDICT_KEYS[shape.rating];
  const checkText = useCheckText();
  const fixFirst = fixFirstLine(shape.fixFirst.map(checkText), t);
  const { readings } = shape;
  // Spread after the literal markers, which stay readable in the source.
  const unnamed = standIn ? { "data-skeleton-section": undefined } : {};
  return (
    <div className="flex flex-col gap-4">
      <div
        data-skeleton-section="verdict"
        {...unnamed}
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="grid gap-5 p-4 sm:px-[22px] sm:py-5 md:grid-cols-[minmax(0,1fr)_minmax(0,22rem)] md:gap-8">
          <div className="flex min-w-0 items-start gap-4">
            <Bone className="h-[52px] w-[52px] shrink-0 rounded-lg sm:h-16 sm:w-16" />
            <div className="flex min-w-0 flex-col gap-1">
              <p className="text-balance text-base font-semibold leading-snug tracking-tight sm:text-lg">
                <SkeletonText>{t(headline)}</SkeletonText>
              </p>
              <p className="max-w-prose text-[13.5px] leading-relaxed sm:text-sm">
                <SkeletonText>{t(detail)}</SkeletonText>
              </p>
              {fixFirst && (
                <p className="text-[13.5px] font-medium leading-relaxed sm:text-sm">
                  <SkeletonText>{fixFirst}</SkeletonText>
                </p>
              )}
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-2.5">
            <Bone className="h-9 w-24" />
            <StatSummaryStripSkeleton
              parts={SEVERITY_ORDER.map((severity) => ({
                label: severityLabel(severity),
                count: shape.counts[severity] ?? 0,
              }))}
            />
          </div>
        </div>
        <div className="overflow-hidden border-t border-border/50">
          <div
            className={cn(
              "-ml-px -mt-px grid grid-cols-2 max-sm:[&>:last-child:nth-child(odd)]:col-span-2 sm:grid-cols-[repeat(var(--sm-cols),minmax(0,1fr))] lg:grid-cols-[repeat(var(--cols),minmax(0,1fr))]",
              readings > 6 &&
                "sm:max-lg:[&>:last-child:nth-child(3n+1)]:col-span-3",
            )}
            style={
              {
                "--cols": readings,
                "--sm-cols": readings >= 6 ? 3 : readings,
              } as CSSProperties
            }
          >
            {Array.from({ length: readings }).map((_, i) => (
              <div
                key={i}
                className="flex min-w-0 flex-col gap-0.5 border-l border-t border-border/50 px-3 py-3 sm:px-4"
              >
                <Bone className="h-6 w-16" />
                <Bone className="h-4 w-20" />
              </div>
            ))}
          </div>
        </div>
      </div>

      {afterSummary}

      {/* The target type line above the tabs. */}
      {shape.target && <Bone className="h-7 w-64 max-w-full" />}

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
        {...unnamed}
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
        <div data-skeleton-varies="rows">
          <div className="px-4 pb-1.5 pt-3.5 text-[13px]">
            <SkeletonText width={80} />
          </div>
          <div
            data-skeleton-group
            className="divide-y divide-border border-t border-border"
          >
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="grid grid-cols-1 gap-x-4 gap-y-1.5 py-3 pl-4 pr-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-center"
              >
                <div className="flex flex-col gap-1">
                  <Bone className="h-[19px] w-3/4" />
                  <Bone className="h-5 w-full" />
                </div>
                <Bone className="h-5 w-20 sm:w-28" />
              </div>
            ))}
          </div>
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
