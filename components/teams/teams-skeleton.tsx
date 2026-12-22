"use client";

import { useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { AppPageShell } from "@/components/shared/app-page-shell";
import {
  SkeletonBlock,
  SkeletonRegion,
  SkeletonText,
} from "@/components/shared/skeleton";
import { Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { TeamAvatarPicker } from "./team-avatar-picker";
import { TeamDetailHeader } from "./team-detail-header";
import { TeamsList } from "./teams-list";
import { useTeamsSeed } from "./teams-seed";
import type { Member } from "./teams-types";
import { TeamSideRail } from "./team-side-rail";
import { cn } from "@/lib/ui/utils";
import { hasTeamPermission } from "@/lib/config/client-constants";

/**
 * The team row's grid, shared with TeamsList so a placeholder row and a real
 * one are the same box. Phone: picture, name block, chevron, with the role tag
 * under the name. From sm: picture, name, a role column, the chevron.
 */
export const TEAM_ROW_GRID =
  "grid grid-cols-[2.25rem_minmax(0,1fr)_1.25rem] items-center gap-x-3 gap-y-1 px-4 sm:grid-cols-[2.25rem_minmax(0,1fr)_7.5rem_1.25rem] sm:px-5";

const ROWS = ["48%", "65%", "52%"];

const NO_TEAM = { id: 0, name: "", avatar_url: null } as Parameters<
  typeof TeamAvatarPicker
>[0]["team"];

/** The list panel while /teams loads (teams-loading.html): the header band and
 *  three rows the height of real ones. The title and Create team stay real. */
export function TeamsDataSkeleton() {
  const t = useTranslations("teams");
  const seed = useTeamsSeed();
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
          {Array.from(
            { length: seed?.teams.length || ROWS.length },
            (_, i) => ROWS[i % ROWS.length],
          ).map((w, i) => (
            <div key={i} className={cn(TEAM_ROW_GRID, "min-h-[60px] py-3")}>
              <SkeletonBlock
                width={36}
                height={36}
                className="row-span-2 rounded-full sm:row-span-1"
              />
              <div className="flex min-w-0 flex-col gap-1 sm:gap-0">
                <SkeletonBlock width={w} height={20} />
                <SkeletonBlock width="35%" className="h-4 sm:h-[18px]" />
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
  // The team the deep link names, as far as the server already knows it.
  const seed = useTeamsSeed();
  const id = useSearchParams()?.get("team");
  const team = seed?.teams.find((x) => String(x.id) === id);
  const members = seed?.members.filter((m) => m.team_id === team?.id) ?? [];
  const pending =
    seed?.invites.find((x) => x.team_id === team?.id)?.pending ?? 0;
  return (
    <SkeletonRegion label={t("loadingTeam")}>
      <div className="flex flex-col gap-4">
        {team ? (
          <div inert className="contents">
            <TeamDetailHeader
              team={team}
              currentRole={team.role}
              memberCount={team.member_count}
              members={members as unknown as Member[]}
              ownUserId={seed?.userId}
              onRename={async () => {}}
              onInvite={() => {}}
              onDelete={() => {}}
              onLeave={() => {}}
              onAvatarChange={() => {}}
              onAvatarError={() => {}}
            />
          </div>
        ) : (
          // Without the server's copy: the header as its owner sees it.
          <div
            data-skeleton-section="team-header"
            inert
            className="rounded-xl border border-border bg-card px-5 py-5 sm:px-6"
          >
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex min-w-60 flex-1 items-center gap-3.5">
                <SkeletonBlock
                  width={56}
                  height={56}
                  className="rounded-full"
                />
                <div className="min-w-0 flex-1">
                  <div className="flex h-11 items-center sm:h-8">
                    <SkeletonBlock width="50%" height={28} />
                  </div>
                  <p className="mt-1 text-sm">
                    <SkeletonText>
                      {t.markup("memberSummary", { count: 3, pill: () => "" })}
                    </SkeletonText>
                  </p>
                  <TeamAvatarPicker
                    team={NO_TEAM}
                    onChange={() => {}}
                    onError={() => {}}
                  />
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Button variant="outline" className="h-11 gap-1.5 sm:h-9">
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  {t("invite")}
                </Button>
                <SkeletonBlock className="h-11 w-11 sm:h-9 sm:w-9" />
              </div>
            </div>
          </div>
        )}
        {/* The loaded page's grid (app/teams/page.tsx): people on the left, the
            roles rail on the right from md, so nothing moves on arrival. */}
        <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-[minmax(0,1fr)_320px]">
          <div className="flex min-w-0 flex-col gap-4">
            <div
              data-skeleton-section="members"
              className="min-w-0 overflow-hidden rounded-xl border border-border bg-card"
            >
              <div className="border-b border-border px-4 py-3.5">
                <SkeletonBlock width={96} height={24} />
              </div>
              <div className="divide-y divide-border/70">
                {Array.from(
                  { length: team?.member_count ?? 4 },
                  (_, i) => ["48%", "65%", "52%", "69%"][i % 4],
                ).map((w, i) => (
                  <div
                    key={i}
                    className="flex min-h-[60px] items-center gap-3 px-4 py-2.5"
                  >
                    <SkeletonBlock
                      width={36}
                      height={36}
                      className="rounded-full"
                    />
                    <div className="flex min-w-0 flex-1 flex-col">
                      <SkeletonBlock width={w} height={20} />
                      <SkeletonBlock width="40%" height={16} />
                    </div>
                    <SkeletonBlock width={56} height={18} />
                    <span
                      className={cn(
                        "w-11 sm:w-8",
                        (!team ||
                          hasTeamPermission(team.role, "manage_members")) &&
                          "h-11 sm:h-8",
                      )}
                      aria-hidden
                    />
                  </div>
                ))}
              </div>
            </div>
            {pending > 0 && (
              <div className="overflow-hidden rounded-xl border border-border bg-card">
                <div className="border-b border-border px-4 py-3.5">
                  <h2 className="text-base font-semibold tracking-tight text-foreground">
                    {t("pendingInvitesHeading")}
                  </h2>
                </div>
                <ul className="divide-y divide-border/70">
                  {Array.from({ length: pending }, (_, i) => (
                    <li
                      key={i}
                      className="flex min-h-[52px] items-center gap-3 px-4 py-2.5"
                    >
                      <SkeletonBlock
                        width={36}
                        height={36}
                        className="rounded-full"
                      />
                      <div className="min-w-0 flex-1">
                        <SkeletonBlock width="60%" height={20} />
                        <SkeletonBlock width="40%" height={16} />
                      </div>
                      <span className="h-11 w-11 sm:h-8 sm:w-8" aria-hidden />
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          {/* The rail needs no data but the role, which adds the owner's plan
              numbers once known. */}
          <div inert>
            <TeamSideRail
              currentRole={team?.role ?? ""}
              limits={seed?.limits ?? null}
              ownedTeams={
                seed?.teams.filter((x) => x.role === "owner").length ?? 0
              }
              memberCount={team?.member_count ?? 0}
              inviteCount={pending}
            />
          </div>
        </div>
      </div>
    </SkeletonRegion>
  );
}

/**
 * The route fallback (app/teams/loading.tsx). It renders before the page
 * component exists, so it is the list in its own loading state, switched off:
 * the title row, the invitations and the search box are exactly the page's.
 */
export function TeamsSkeleton() {
  const seed = useTeamsSeed();
  return (
    <AppPageShell className="flex flex-col gap-5">
      <div inert>
        <TeamsList
          teams={[]}
          loading
          searchQuery=""
          teamLimit={seed?.limits?.teams ?? null}
          invitations={null}
          onSearchChange={() => {}}
          onShowCreate={() => {}}
          onOpenTeam={() => {}}
        />
      </div>
    </AppPageShell>
  );
}
