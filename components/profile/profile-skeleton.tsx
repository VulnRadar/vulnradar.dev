"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import {
  PROFILE_SECTION_GROUPS,
  resolveProfileTab,
} from "@/components/profile/profile-sections";
import { PROFILE_TAB_SKELETONS } from "@/components/profile/tab-skeletons";

/**
 * The section column only. The title and the section nav beside it need no
 * data, so ProfileContent renders both for real from its first frame and
 * swaps only this column.
 *
 * Shaped as the section ?tab= names. useSearchParams answers on the server
 * too, so app/profile/loading.tsx's first HTML is already that section's
 * picture rather than a neutral block the browser paints until hydration. An
 * old link to content that moved to its own page stays neutral.
 */
export function ProfileDataSkeleton() {
  const t = useTranslations("profile.loading");
  const params = useSearchParams();
  const target = resolveProfileTab(
    params?.get("tab") ?? "general",
    params?.get("dtab") ?? "",
  );
  const Section =
    target?.kind === "section" ? PROFILE_TAB_SKELETONS[target.id] : null;
  // Developer, privacy, data, AI and referrals are whole regions already (the
  // tab shows the same one while its own data loads), so they are not wrapped
  // in a second announcement.
  if (Section && target?.kind === "section" && OWN_REGION.has(target.id)) {
    return <Section />;
  }
  return (
    <SkeletonRegion label={t("account")}>
      {Section ? (
        <Section />
      ) : (
        <SkeletonBlock width="100%" height={240} className="rounded-xl" />
      )}
    </SkeletonRegion>
  );
}

const OWN_REGION = new Set(["developer", "privacy", "data", "ai", "referrals"]);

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
  const tp = useTranslations("profile.page");
  return (
    <AppPageShell
      maxWidth="max-w-5xl"
      padding="py-8 sm:py-10"
      className="lg:px-8 flex flex-col gap-6"
    >
      <div>
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
          {tp("title")}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">{tp("subtitle")}</p>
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
