import { useTranslations } from "next-intl";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";

/**
 * The Developer section as it arrives (profile-api-keys-loading.html): the
 * API keys heading with its two buttons, the v3 and v4 note, two key cards,
 * the CI box, and the two rows that link to Alerts and Schedules. Heights are
 * the loaded lines' own (a 14px line at the default leading is 20px, a 13px
 * meta line 18px), so nothing moves when the real cards replace these.
 */
export function DeveloperTabSkeleton() {
  const t = useTranslations("profileDeveloper");
  return (
    <SkeletonRegion label={t("skeleton.tab")}>
      <div className="flex flex-col gap-8">
        <div data-skeleton-section="keys" className="flex flex-col gap-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-1 basis-60 flex-col gap-1">
              <SkeletonBlock width={80} height={20} />
              <SkeletonBlock width="85%" height={20} />
            </div>
            <div className="flex w-full flex-col-reverse gap-2 sm:w-auto sm:flex-row">
              <SkeletonBlock height={36} className="w-full sm:w-36" />
              <SkeletonBlock
                height={36}
                className="h-11 w-full sm:h-9 sm:w-28"
              />
            </div>
          </div>
          <SkeletonBlock width="100%" height={70} className="rounded-lg" />
          {[0, 1].map((i) => (
            <div
              key={i}
              className="flex flex-col gap-3 rounded-xl border border-border/50 bg-card/50 p-4"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 flex-1 flex-col gap-1">
                  <SkeletonBlock width="40%" height={20} />
                  <SkeletonBlock width="30%" height={16} />
                  <SkeletonBlock width="70%" height={18} />
                </div>
                <SkeletonBlock height={36} className="size-11 sm:h-9 sm:w-40" />
              </div>
              <SkeletonBlock width={180} height={22} />
              <div className="flex flex-col gap-1.5">
                <SkeletonBlock width="100%" height={16} />
                <SkeletonBlock
                  width="100%"
                  height={6}
                  className="rounded-full"
                />
              </div>
            </div>
          ))}
          <SkeletonBlock width="100%" height={200} className="rounded-xl" />
          <SkeletonBlock width="75%" height={20} />
        </div>
        <div data-skeleton-section="also" className="flex flex-col gap-3">
          <SkeletonBlock width={140} height={24} />
          <div className="rounded-xl border border-border bg-card divide-y divide-border/70">
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex min-h-14 items-center gap-3 px-4 py-3"
              >
                <SkeletonBlock width={16} height={16} />
                <div className="flex flex-1 flex-col gap-1">
                  <SkeletonBlock width="35%" height={20} />
                  <SkeletonBlock width="25%" height={18} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}
