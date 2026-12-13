import { TEAM_ROLES } from "@/lib/config/client-constants";
import { ROLE_ABILITIES, ROLE_ICONS, ROLE_ORDER } from "./teams-types";

/** "3 of 5", or the bare count when the plan sets no cap (-1). */
export function ofLimit(count: number, limit: number): string {
  return limit < 0 ? String(count) : `${count} of ${limit}`;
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
  const showPlan = currentRole === TEAM_ROLES.OWNER && limits !== null;
  return (
    <aside
      data-skeleton-section="team-rail"
      className="divide-y divide-border rounded-xl border border-border bg-card"
    >
      <div className="px-4 py-4 sm:px-5">
        <h2 className="mb-2.5 text-base font-semibold tracking-tight text-foreground">
          What the roles mean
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
                  {role}
                </dt>
                <dd className="mt-px text-muted-foreground">
                  {ROLE_ABILITIES[role]}
                </dd>
              </div>
            );
          })}
        </dl>
      </div>

      {showPlan && (
        <div className="px-4 py-4 sm:px-5">
          <h2 className="mb-2.5 text-base font-semibold tracking-tight text-foreground">
            On your plan
          </h2>
          <dl className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-2 text-sm">
            <dt className="text-muted-foreground">Teams you own</dt>
            <dd className="text-right tabular-nums text-foreground">
              {ofLimit(ownedTeams, limits.teams)}
            </dd>
            {/* A pending invite holds a seat (POST /teams/members counts
                both), so the seats line is members plus invites. */}
            <dt className="text-muted-foreground">Members in this team</dt>
            <dd className="text-right tabular-nums text-foreground">
              {memberCount}
            </dd>
            <dt className="text-muted-foreground">Seats used</dt>
            <dd className="text-right tabular-nums text-foreground">
              {ofLimit(memberCount + inviteCount, limits.teamMembers)}
            </dd>
            <dt className="text-muted-foreground">Pending invites</dt>
            <dd className="text-right tabular-nums text-foreground">
              {inviteCount}
            </dd>
          </dl>
        </div>
      )}

      <p className="px-4 py-4 text-sm text-muted-foreground sm:px-5">
        Everyone in the team can open every report run under it. Leaving or
        being removed ends that access right away; scan history stays with
        whoever ran the scan.
      </p>
    </aside>
  );
}
