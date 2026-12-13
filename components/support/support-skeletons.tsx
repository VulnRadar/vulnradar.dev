import { useTranslations } from "next-intl";
import {
  SkeletonBlock,
  SkeletonPanel,
  SkeletonRegion,
} from "@/components/shared/skeleton";

/**
 * What /support looks like while the ticket list is on its way: the tab strip,
 * a panel of rows the height of real ones (14px title over a 12px meta line in
 * a py-3.5 row) and the rail. The page header and its button are not drawn
 * here because they need no data. Section names match the loaded view's
 * data-skeleton-section, in the same order.
 */
export function TicketListSkeleton() {
  const t = useTranslations("support");
  return (
    <SkeletonRegion label={t("skeleton.list")}>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-[minmax(0,1fr)_320px] md:items-start">
        <div className="min-w-0">
          <div
            data-skeleton-section="tabs"
            className="flex h-[45px] gap-6 border-b border-border pt-3.5"
          >
            <SkeletonBlock width={44} height={16} />
            <SkeletonBlock width={128} height={16} />
            <SkeletonBlock width={96} height={16} />
          </div>
          <div
            data-skeleton-section="tickets"
            className="mt-4 overflow-hidden rounded-xl border border-border bg-card"
          >
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className="border-t border-border/70 px-4 py-3.5 first:border-t-0"
              >
                <SkeletonBlock width={`${70 - i * 8}%`} height={20} />
                <div className="mt-1.5">
                  <SkeletonBlock width="55%" height={18} />
                </div>
              </div>
            ))}
          </div>
        </div>
        <div data-skeleton-section="rail">
          <SkeletonPanel className="p-0 sm:p-0">
            <div className="space-y-3 p-4 sm:p-5">
              <SkeletonBlock width="55%" height={24} />
              <SkeletonBlock width="80%" height={20} />
              <SkeletonBlock width="60%" height={20} />
              <SkeletonBlock width="70%" height={20} />
            </div>
            <div className="space-y-2 border-t border-border p-4 sm:p-5">
              <SkeletonBlock width="30%" height={24} />
              <SkeletonBlock width="100%" height={20} />
              <SkeletonBlock width="100%" height={20} />
              <SkeletonBlock width="100%" height={20} />
            </div>
          </SkeletonPanel>
        </div>
      </div>
    </SkeletonRegion>
  );
}

/**
 * A thread on its way: the title block with its status strip, three message
 * bubbles alternating sides, and the composer. The "All tickets" row above
 * the panel is real, so it is not drawn.
 */
export function TicketThreadSkeleton() {
  const t = useTranslations("support");
  return (
    <SkeletonRegion label={t("skeleton.thread")}>
      <div className="overflow-hidden rounded-xl border border-border bg-card">
        <div data-skeleton-section="thread-header" className="p-4 sm:p-5">
          <SkeletonBlock width="60%" height={32} />
          <div className="mt-2">
            <SkeletonBlock width="45%" height={20} />
          </div>
          <div className="mt-4">
            <SkeletonBlock width="100%" height={48} className="rounded-lg" />
          </div>
        </div>
        <div
          data-skeleton-section="messages"
          className="grid gap-[18px] border-t border-border px-4 py-5 sm:px-[18px]"
        >
          {[
            ["end", 48],
            ["start", 96],
            ["end", 48],
          ].map(([side, h], i) => (
            <div
              key={i}
              className={`flex flex-col gap-1 ${side === "end" ? "items-end" : "items-start"}`}
            >
              <SkeletonBlock width={140} height={16} />
              <SkeletonBlock
                width="70%"
                height={Number(h)}
                className="rounded-lg"
              />
            </div>
          ))}
        </div>
        <div
          data-skeleton-section="composer"
          className="space-y-2.5 border-t border-border px-4 py-3.5"
        >
          <SkeletonBlock width="100%" height={84} />
          <div className="flex items-center justify-between gap-3">
            <SkeletonBlock width={200} height={18} />
            <SkeletonBlock width={112} height={44} />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
