import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { cn } from "@/lib/ui/utils";

/**
 * The team row's grid, shared with TeamsList so a placeholder row and a real
 * one are the same box. Phone: picture, name block, chevron, with the role tag
 * under the name. From sm: picture, name, a role column, the chevron.
 */
export const TEAM_ROW_GRID =
  "grid grid-cols-[2.25rem_minmax(0,1fr)_1.25rem] items-center gap-x-3 gap-y-1 px-4 sm:grid-cols-[2.25rem_minmax(0,1fr)_7.5rem_1.25rem] sm:px-5";

const ROWS = ["48%", "65%", "52%"];

/** The list panel while /teams loads (teams-loading.html): the header band and
 *  three rows the height of real ones. The title and Create team stay real. */
export function TeamsDataSkeleton() {
  const t = useTranslations("teams");
  return (
    <SkeletonRegion label={t("loadingTeams")}>
      <div
        data-skeleton-section="teams-list"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div
          className={cn(
            TEAM_ROW_GRID,
            "hidden border-b border-border py-2.5 sm:grid",
          )}
        >
          <SkeletonBlock width={40} height={16} className="col-span-2" />
          <SkeletonBlock width={64} height={16} />
          <span />
        </div>
        <div className="divide-y divide-border/70">
          {ROWS.map((w, i) => (
            <div key={i} className={cn(TEAM_ROW_GRID, "min-h-[60px] py-3")}>
              <SkeletonBlock
                width={36}
                height={36}
                className="row-span-2 rounded-full sm:row-span-1"
              />
              <div className="flex min-w-0 flex-col gap-1">
                <SkeletonBlock width={w} height={20} />
                <SkeletonBlock width="35%" height={16} />
              </div>
              <SkeletonBlock
                width={56}
                height={18}
                className="col-start-2 row-start-2 sm:col-start-3 sm:row-start-1"
              />
              <span className="col-start-3 row-span-2 row-start-1 sm:col-start-4 sm:row-span-1" />
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}

/** One team while it loads from a deep link (team-loading.html): the header
 *  panel and the members panel, below the real Back to teams control. */
export function TeamDetailSkeleton() {
  const t = useTranslations("teams");
  return (
    <SkeletonRegion label={t("loadingTeam")}>
      <div className="flex flex-col gap-4">
        <div
          data-skeleton-section="team-header"
          className="flex items-center gap-3.5 rounded-xl border border-border bg-card px-5 py-5 sm:px-6"
        >
          <SkeletonBlock width={56} height={56} className="rounded-full" />
          <div className="flex min-w-0 flex-1 flex-col gap-2">
            <SkeletonBlock width="40%" height={28} />
            <SkeletonBlock width="25%" height={20} />
          </div>
        </div>
        {/* The loaded page's grid (app/teams/page.tsx): people on the left, the
            roles rail on the right from md, so nothing moves on arrival. */}
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,1fr)_320px]">
          <div
            data-skeleton-section="members"
            className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
          >
            <div className="border-b border-border px-4 py-3.5">
              <SkeletonBlock width={96} height={24} />
            </div>
            <div className="divide-y divide-border/70">
              {["48%", "65%", "52%", "69%"].map((w, i) => (
                <div
                  key={i}
                  className="flex min-h-[60px] items-center gap-3 px-4 py-2.5"
                >
                  <SkeletonBlock
                    width={36}
                    height={36}
                    className="rounded-full"
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <SkeletonBlock width={w} height={20} />
                    <SkeletonBlock width="40%" height={16} />
                  </div>
                  <SkeletonBlock width={56} height={18} />
                  <span className="w-11 sm:w-8" aria-hidden />
                </div>
              ))}
            </div>
          </div>
          <div
            data-skeleton-section="team-rail"
            className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-4 py-4 sm:px-5"
          >
            <SkeletonBlock width="60%" height={24} />
            {["70%", "85%", "75%", "80%", "65%", "70%"].map((w, i) => (
              <div key={i} className="flex flex-col gap-1">
                <SkeletonBlock width={72} height={20} />
                <SkeletonBlock width={w} height={20} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

/**
 * The route fallback (app/teams/loading.tsx). It renders before the page
 * component exists, so it draws the title row too, at the real sizes: the
 * Tier B title, the one-line intro and the 44px (40px from sm) Create team.
 */
export function TeamsSkeleton() {
  const t = useTranslations("teams");
  return (
    <AppPageShell className="flex flex-col gap-5">
      <SkeletonRegion label={t("loadingTeams")}>
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
          <div className="flex min-w-0 flex-col gap-1">
            <SkeletonBlock width={96} height={32} />
            <SkeletonBlock width={180} height={20} />
          </div>
          <SkeletonBlock width={136} height={40} />
        </div>
      </SkeletonRegion>
      <TeamsDataSkeleton />
    </AppPageShell>
  );
}
