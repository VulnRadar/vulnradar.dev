"use client";

import { useTranslations } from "next-intl";
import { InfoHint } from "@/components/shared/info-hint";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonRow,
} from "@/components/shared/skeleton";

/** Enough to fill the list to its cap, where the loaded one starts to scroll. */
const ROW_COUNT = 8;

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
            className="rounded-xl border border-dashed border-border bg-card/50"
          >
            <div className="flex min-h-[300px] flex-col items-center justify-center gap-3 p-12">
              <SkeletonBlock width={28} height={28} className="rounded-full" />
              <SkeletonBlock width={224} height={20} />
            </div>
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
          {/* The search box needs no data, so it is the real one, off. */}
          <div inert className="border-b border-border px-4 py-3">
            <ListSearchInput
              value=""
              onChange={() => {}}
              placeholder={t("searchPlaceholder")}
              label={t("searchLabel")}
              className="flex-none"
              disabled
            />
          </div>
          <div
            data-skeleton-varies="rows"
            className="max-h-[440px] divide-y divide-border/50 overflow-y-auto"
          >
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
  const t = useTranslations("badge");
  return (
    <AppPageShell padding="py-8 sm:py-10">
      <header className="mb-6 max-w-2xl">
        <div className="flex items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
            {t("heading")}
          </h1>
          <InfoHint label={t("aboutUpdates")}>{t("aboutUpdatesBody")}</InfoHint>
        </div>
        <p className="text-muted-foreground mt-2 leading-relaxed">
          {t("intro")}
        </p>
      </header>
      <BadgeDataSkeleton />
    </AppPageShell>
  );
}
