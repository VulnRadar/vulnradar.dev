"use client";

import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import {
  PROFILE_SECTION_GROUPS,
  resolveProfileTab,
} from "@/components/profile/profile-sections";
import { useQueryParam } from "@/lib/ui/url-state";

/**
 * The section column only. The title and the section nav beside it need no
 * data, so ProfileContent renders both for real from its first frame and
 * swaps only this column: the section you picked stays clickable while the
 * account loads.
 *
 * Shaped as General, which is where /profile lands unless ?tab= says
 * otherwise (profile-general-loading.html): the personal information panel
 * with its avatar row and the name and email rows, then the language panel.
 * Each part carries the data-skeleton-section name of the loaded section it
 * stands in for, and only while General is the section being loaded: on any
 * other ?tab= the shape is a stand-in, and naming sections the loaded tab does
 * not have is what the skeleton check reports. The other sections draw their own loading state once their
 * code has arrived; this is what shows while it is on its way.
 */
export function ProfileDataSkeleton() {
  const t = useTranslations("profile.loading");
  const [tab] = useQueryParam<string>("tab", "general");
  const target = resolveProfileTab(tab);
  const general = target.kind === "section" && target.id === "general";
  // Spread after the literal markers: they stay readable in the source, and
  // are removed while another section is the one loading.
  const unnamed = general ? {} : { "data-skeleton-section": undefined };
  return (
    <SkeletonRegion label={t("account")}>
      <div className="flex flex-col gap-8">
        <div
          data-skeleton-section="personal"
          {...unnamed}
          className="flex flex-col gap-3"
        >
          <SectionHeadingSkeleton titleWidth={170} />
          <div className="rounded-xl border border-border bg-card divide-y divide-border/70">
            <div className="flex items-start gap-4 px-4 py-4 sm:px-[18px]">
              <SkeletonBlock width={56} height={56} className="rounded-full" />
              <div className="flex flex-1 flex-col gap-1">
                <SkeletonBlock width={110} height={20} />
                <SkeletonBlock width={170} height={18} />
                <div className="mt-2.5 flex gap-2">
                  <SkeletonBlock className="h-11 w-24 sm:h-8" />
                  <SkeletonBlock className="h-11 w-32 sm:h-8" />
                </div>
              </div>
            </div>
            {[0, 1].map((i) => (
              <div
                key={i}
                className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5 px-4 py-3.5 sm:px-[18px]"
              >
                <div className="flex min-w-0 flex-1 basis-[60%] flex-col gap-1">
                  <SkeletonBlock width={90} height={18} />
                  <SkeletonBlock width="50%" height={20} />
                </div>
                {i === 1 && <SkeletonBlock className="h-11 w-44 sm:h-8" />}
              </div>
            ))}
          </div>
        </div>
        <div
          data-skeleton-section="language"
          {...unnamed}
          className="flex flex-col gap-3"
        >
          <SectionHeadingSkeleton titleWidth={90} />
          <div className="rounded-xl border border-border bg-card px-4 py-4 sm:px-[18px]">
            <SkeletonBlock height={40} className="max-w-[280px]" />
            <div className="mt-3.5 flex flex-col gap-1 border-t border-border/50 pt-3">
              <SkeletonBlock width="95%" height={16} />
              <SkeletonBlock width="70%" height={16} />
            </div>
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

function SectionHeadingSkeleton({ titleWidth }: { titleWidth: number }) {
  return (
    <div className="flex flex-col gap-1">
      <SkeletonBlock width={titleWidth} height={24} />
      <SkeletonBlock width="55%" height={20} />
    </div>
  );
}

/**
 * The same column inside the app chrome, for app/profile/loading.tsx, which
 * runs before ProfileContent exists. The title and the section nav are
 * placeholders here for that reason and only that reason: nothing has
 * mounted yet to draw them for real. Measured off the real frame: one 44px
 * picker button on a phone, and from 640px a 188px column of 34px entries
 * grouped as profile-sections.ts groups them.
 *
 * lg:px-8 rather than the shell default alone: /profile is the one app page
 * that widens its gutter at lg, and the two must not disagree.
 */
export function ProfileSkeleton() {
  return (
    <AppPageShell
      maxWidth="max-w-5xl"
      padding="py-8 sm:py-10"
      className="lg:px-8 flex flex-col gap-6"
    >
      <div className="flex flex-col gap-1">
        <SkeletonBlock width={210} className="h-7 sm:h-8" />
        <SkeletonBlock width={300} height={20} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-[188px_minmax(0,1fr)] sm:gap-10">
        <div data-skeleton-section="sections" className="min-w-0">
          <SkeletonBlock height={44} className="w-full sm:hidden" />
          <div className="hidden flex-col sm:flex">
            {PROFILE_SECTION_GROUPS.map((group, g) => (
              <div key={group.label} className={g === 0 ? "" : "pt-4"}>
                <SkeletonBlock width={80} height={20} className="mx-2.5 mb-1" />
                <div className="flex flex-col gap-px">
                  {group.sections.map((s) => (
                    <SkeletonBlock key={s.id} height={34} className="w-full" />
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
        <div className="min-w-0 max-w-[740px]">
          <ProfileDataSkeleton />
        </div>
      </div>
    </AppPageShell>
  );
}
