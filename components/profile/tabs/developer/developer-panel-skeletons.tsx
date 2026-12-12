import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";

/**
 * The loading state of the webhooks and schedules panels: the same section,
 * card, form and rows as the loaded panel, at the same heights, so nothing
 * moves when the lists arrive. Each root carries the `data-skeleton-section`
 * its loaded panel carries.
 *
 * Heights come from the real lines: a 16px heading at leading-6 is 24px, a
 * 14px description 20px, a 40px input, a 14px row title 20px, a 12px mono
 * line 16px.
 */

/** The card's frame: `Card` plus its `pt-6` content, as the loaded panel has. */
function PanelFrame({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border/50 bg-card/50">
      <div className="space-y-4 p-6">{children}</div>
    </div>
  );
}

function AddFormSkeleton({ fields }: { fields: number }) {
  return (
    <div className="flex flex-col gap-3 rounded-lg border border-border bg-secondary/30 p-4">
      <div className="flex flex-col gap-2 sm:flex-row">
        {Array.from({ length: fields }).map((_, i) => (
          <SkeletonBlock
            key={i}
            height={40}
            className={i === 0 ? "w-full sm:flex-1" : "w-full sm:w-44"}
          />
        ))}
        <SkeletonBlock height={40} className="w-full sm:w-20" />
      </div>
      <SkeletonBlock width={160} height={20} />
    </div>
  );
}

export function WebhooksPanelSkeleton() {
  const t = useTranslations("profileDeveloper");
  return (
    <SkeletonRegion label={t("skeleton.webhooks")}>
      <section data-skeleton-section="webhooks" className="flex flex-col gap-4">
        <div className="flex flex-col gap-0.5">
          <SkeletonBlock width={192} height={24} />
          <SkeletonBlock width="60%" height={20} className="mt-0.5" />
        </div>
        <PanelFrame>
          <SkeletonBlock height={64} className="rounded-lg" />
          <AddFormSkeleton fields={2} />
          <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-3 px-4 py-4 sm:flex-row sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <SkeletonBlock width={180} height={20} />
                  <SkeletonBlock width={220} height={16} />
                  <SkeletonBlock width={260} height={20} />
                </div>
                <div className="flex items-center gap-2">
                  <SkeletonBlock width={72} height={32} />
                  <SkeletonBlock width={32} height={32} />
                </div>
              </div>
            ))}
          </div>
        </PanelFrame>
      </section>
    </SkeletonRegion>
  );
}

export function SchedulesPanelSkeleton() {
  const t = useTranslations("profileDeveloper");
  return (
    <SkeletonRegion label={t("skeleton.schedules")}>
      <section
        data-skeleton-section="schedules"
        className="flex flex-col gap-4"
      >
        <div className="flex flex-col gap-0.5">
          <SkeletonBlock width={160} height={24} />
          <SkeletonBlock width="55%" height={20} className="mt-0.5" />
        </div>
        <PanelFrame>
          <AddFormSkeleton fields={2} />
          <div className="divide-y divide-border/60 overflow-hidden rounded-lg border border-border">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:justify-between"
              >
                <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                  <SkeletonBlock width={240} height={20} />
                  <SkeletonBlock width={300} height={16} />
                </div>
                <div className="flex items-center gap-1">
                  <SkeletonBlock width={28} height={28} />
                  <SkeletonBlock width={28} height={28} />
                  <SkeletonBlock width={28} height={28} />
                </div>
              </div>
            ))}
          </div>
        </PanelFrame>
      </section>
    </SkeletonRegion>
  );
}
