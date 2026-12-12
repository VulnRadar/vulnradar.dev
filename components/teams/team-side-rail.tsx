import { useTranslations } from "next-intl";
import { TEAM_ROLES } from "@/lib/config/client-constants";
import {
  ROLE_ABILITY_KEYS,
  ROLE_ICONS,
  ROLE_ORDER,
  type TeamsT,
} from "./teams-types";
import { roleLabelOf } from "./use-role-text";

/** "3 of 5", or the bare count when the plan sets no cap (-1). */
export function ofLimit(count: number, limit: number, t: TeamsT): string {
  return limit < 0 ? String(count) : t("ofLimit", { count, limit });
}

/**
 * The team page's right rail (team.html): what every role allows, the owner's
 * plan numbers, and the one-paragraph rule about who sees what. Below md it is
 * the last panel in the column.
 *
 * "On your plan" is the owner's alone: the seat cap that applies to a team is
 * its owner's plan, so another member's own limits would be the wrong numbers.
 * The teams count is teams owned, which is what POST /teams counts against the
 * cap; teams you were only invited to do not use it up.
 */
export function TeamSideRail({
  currentRole,
  limits,
  ownedTeams,
  memberCount,
  inviteCount,
}: {
  currentRole: string;
  /** The signed-in account's plan limits, or null when billing is off. */
  limits: { teams: number; teamMembers: number } | null;
  ownedTeams: number;
  memberCount: number;
  inviteCount: number;
}) {
  const t = useTranslations("teams");
  const showPlan = currentRole === TEAM_ROLES.OWNER && limits !== null;
  return (
    <aside
      data-skeleton-section="team-rail"
      className="divide-y divide-border rounded-xl border border-border bg-card"
    >
      <div className="px-4 py-4 sm:px-5">
        <h2 className="mb-2.5 text-base font-semibold tracking-tight text-foreground">
          {t("railRolesHeading")}
        </h2>
        <dl className="flex flex-col gap-2.5 text-sm">
          {ROLE_ORDER.map((role) => {
            const Icon = ROLE_ICONS[role];
            return (
              <div key={role}>
                <dt className="flex items-center gap-1.5 font-semibold capitalize text-foreground">
                  {Icon && (
                    <Icon
                      className="h-3.5 w-3.5 text-muted-foreground"
                      aria-hidden="true"
                    />
                  )}
                  {roleLabelOf(t, role)}
                </dt>
                <dd className="mt-px text-muted-foreground">
                  {t(ROLE_ABILITY_KEYS[role])}
                </dd>
              </div>
            );
          })}
        </dl>
      </div>

      {showPlan && (
        <div className="px-4 py-4 sm:px-5">
          <h2 className="mb-2.5 text-base font-semibold tracking-tight text-foreground">
            {t("railPlanHeading")}
          </h2>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">{t("railTeamsOwned")}</dt>
            <dd className="text-right tabular-nums text-foreground">
              {ofLimit(ownedTeams, limits.teams, t)}
            </dd>
            {/* A pending invite holds a seat (POST /teams/members counts
                both), so the seats line is members plus invites. */}
            <dt className="text-muted-foreground">{t("railMembers")}</dt>
            <dd className="text-right tabular-nums text-foreground">
              {memberCount}
            </dd>
            <dt className="text-muted-foreground">{t("railSeats")}</dt>
            <dd className="text-right tabular-nums text-foreground">
              {ofLimit(memberCount + inviteCount, limits.teamMembers, t)}
            </dd>
            <dt className="text-muted-foreground">{t("railPending")}</dt>
            <dd className="text-right tabular-nums text-foreground">
              {inviteCount}
            </dd>
          </dl>
        </div>
      )}

      <p className="px-4 py-4 text-sm text-muted-foreground sm:px-5">
        {t("railNote")}
      </p>
    </aside>
  );
}
