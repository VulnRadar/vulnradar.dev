import { useTranslations } from "next-intl";
import { Skeleton } from "@/components/ui/skeleton";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonRow,
} from "@/components/shared/skeleton";

const ROW_COUNT = 5;

/**
 * The two columns BadgePage fills once its scans arrive: the preview frame on
 * the left (empty, since nothing is selected the moment loading finishes) and
 * the Select a scan panel on the right. Same order, same sections and the same
 * `lg:` step as the loaded page, with the scan list first on a phone, so
 * nothing moves when the scans land.
 *
 * The page's own header is not here. It is a fixed H1 and a fixed paragraph,
 * so the page prints it on the first frame instead.
 */
export function BadgeDataSkeleton() {
  const t = useTranslations("badge");
  return (
    <SkeletonRegion label={t("loadingScans")}>
      <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-w-0 max-lg:order-last">
          <section
            data-skeleton-section="preview"
            className="flex min-h-[300px] flex-col items-center justify-center gap-3 rounded-xl border border-dashed border-border bg-card/50 p-12"
          >
            <SkeletonBlock width={28} height={28} className="rounded-full" />
            <SkeletonBlock width={224} height={20} />
          </section>
        </div>

        <section
          data-skeleton-section="scan-list"
          className="overflow-hidden rounded-xl border border-border bg-card max-lg:order-first"
        >
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <SkeletonBlock width={110} height={24} />
            <SkeletonBlock width={56} height={16} />
          </div>
          <div className="border-b border-border px-4 py-3">
            <Skeleton className="h-10 w-full rounded-md" />
          </div>
          <div className="divide-y divide-border/50">
            {Array.from({ length: ROW_COUNT }).map((_, i) => (
              <SkeletonRow
                key={i}
                lineHeight={16}
                lines={["9rem", "4rem"]}
                lineGap={4}
                trailing={[56]}
                className="px-4 py-3"
              />
            ))}
          </div>
        </section>
      </div>
    </SkeletonRegion>
  );
}

/** The same region inside the app chrome, for app/badge/loading.tsx, which
 *  runs before BadgePage exists and so has no header of its own to keep. */
export function BadgeSkeleton() {
  return (
    <AppPageShell padding="py-8 sm:py-10">
      <div className="mb-6 max-w-2xl">
        <Skeleton className="h-7 w-24 sm:h-8" />
        <div className="mt-2 space-y-2.5">
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-3/4" />
        </div>
      </div>
      <BadgeDataSkeleton />
    </AppPageShell>
  );
}
