"use client";

import Link from "next/link";
import {
  AlertTriangle,
  Plus,
  RefreshCw,
  Search,
  Users,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { plural, pluralize } from "@/lib/ui/plural";
import { ROUTES } from "@/lib/config/client-constants";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { RolePill } from "./role-pill";
import { TeamAvatar } from "./team-avatar";
import { TEAM_ROW_GRID, TeamsDataSkeleton } from "./teams-skeleton";
import { type Team } from "./teams-types";

/** Teams the account owns: what POST /teams counts against the plan's cap.
 *  Teams you were only invited to do not use it up. */
export function ownedTeamCount(teams: readonly Team[]): number {
  return teams.filter((t) => t.role === "owner").length;
}

interface TeamsListProps {
  teams: Team[];
  /** True until the first load settles: the header stays, the list is a
   *  skeleton, and Create team waits for the plan's limits. */
  loading?: boolean;
  /** A failed load. The list becomes an error panel with Try again instead of
   *  an empty list, which would read as "you have no teams". */
  loadError?: string | null;
  onRetry?: () => void;
  searchQuery: string;
  /** Teams the plan lets this account own, or null when billing is off. -1
   *  means no cap. */
  teamLimit: number | null;
  /** Pending invitations addressed to the signed-in user, rendered under the
   *  page title so the page's h1 comes first. */
  invitations?: React.ReactNode;
  /** The teams those invitations are for, to word the "no teams yet" state. */
  invitationTeams?: readonly string[];
  /** The signed-in address, named in the empty state. */
  ownEmail?: string;
  onSearchChange: (q: string) => void;
  onOpenTeam: (team: Team) => void;
  onShowCreate: () => void;
}

export function TeamsList({
  teams,
  loading = false,
  loadError = null,
  onRetry,
  searchQuery,
  teamLimit,
  invitations,
  invitationTeams = [],
  ownEmail,
  onSearchChange,
  onOpenTeam,
  onShowCreate,
}: TeamsListProps) {
  const filtered = teams.filter((t) =>
    t.name.toLowerCase().includes(searchQuery.toLowerCase()),
  );
  const owned = ownedTeamCount(teams);

  // -1 is the plan catalog's "unlimited" sentinel and null means billing is
  // off, so neither is a number worth printing at someone.
  const showsQuota = teamLimit !== null && teamLimit >= 0;
  // teamLimit 0 means this plan has no teams at all: say so first and point at
  // the plans, rather than offering a form the server will refuse.
  const planHasNoTeams = teamLimit === 0;
  const atLimit = showsQuota && teamLimit > 0 && owned >= teamLimit;

  let body: React.ReactNode;
  if (loading) {
    body = <TeamsDataSkeleton />;
  } else if (loadError && teams.length === 0) {
    body = (
      <EmptyState
        icon={AlertTriangle}
        tone="error"
        title="Could not load your teams"
        description={loadError}
        action={
          onRetry && (
            <Button
              size="sm"
              onClick={onRetry}
              className="h-11 gap-1.5 sm:h-8"
              data-primary-action
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Try again
            </Button>
          )
        }
      />
    );
  } else if (filtered.length === 0 && !searchQuery) {
    body = planHasNoTeams ? (
      <EmptyState
        icon={Users}
        title="Teams are not on your plan"
        description="A team shares scans, schedules and alerts with the people you work with. Your plan does not include creating one, but you can still be invited to someone else's team."
        action={
          <Button asChild size="sm" className="h-11 sm:h-8" data-primary-action>
            <Link href={ROUTES.PRICING}>See plans</Link>
          </Button>
        }
      />
    ) : invitationTeams.length > 0 ? (
      <EmptyState
        icon={Users}
        title="No teams yet"
        description={
          invitationTeams.length === 1
            ? `Accept the invitation above to join ${invitationTeams[0]}, or create your own.`
            : "Accept an invitation above to join that team, or create your own."
        }
      />
    ) : (
      <EmptyState
        icon={Users}
        title="You are not in a team"
        description={`A team shares scans, schedules and alerts with the people you work with. Create one, or ask a teammate to invite ${ownEmail || "you"}.`}
        action={
          <Button
            size="sm"
            onClick={onShowCreate}
            className="h-11 gap-1.5 sm:h-8"
            data-primary-action
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Create a team
          </Button>
        }
      />
    );
  } else if (filtered.length === 0) {
    body = (
      <EmptyState
        icon={Search}
        size="sm"
        title={`No team matches ${searchQuery}`}
        description={`Search looks at team names. Clear it to see all ${teams.length}.`}
        action={
          <Button
            variant="outline"
            size="sm"
            onClick={() => onSearchChange("")}
            className="h-11 sm:h-8"
          >
            Clear search
          </Button>
        }
      />
    );
  } else {
    body = (
      <div
        data-skeleton-section="teams-list"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        {/* The header band names the role column: a pill reading "viewer" at
            the end of every row said nothing about whose role it was. */}
        <div
          className={cn(
            TEAM_ROW_GRID,
            "hidden border-b border-border py-2.5 text-xs font-semibold text-muted-foreground sm:grid",
          )}
        >
          <span className="col-span-2">Team</span>
          <span>Your role</span>
          <span aria-hidden />
        </div>
        <ul className="divide-y divide-border/70">
          {filtered.map((team) => (
            <li key={team.id}>
              <button
                type="button"
                onClick={() => onOpenTeam(team)}
                className={cn(
                  TEAM_ROW_GRID,
                  "group min-h-[60px] w-full py-3 text-left transition-colors hover:bg-muted/30",
                  focus.ring,
                  "focus-visible:ring-inset",
                )}
              >
                {/* The team's own picture when it has one, otherwise the
                    owner's face, otherwise the team's initial. */}
                <TeamAvatar
                  name={team.name}
                  avatarUrl={team.avatar_url}
                  fallbackSrc={team.owner_avatar_url}
                  className="row-span-2 sm:row-span-1"
                />
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold text-foreground">
                    {team.name}
                  </p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {pluralize(team.member_count, "member")}
                    {team.role === "owner"
                      ? ", yours"
                      : `, owned by ${team.owner_name || team.owner_email}`}
                  </p>
                </div>
                <RolePill
                  role={team.role}
                  className="col-start-2 row-start-2 sm:col-start-3 sm:row-start-1"
                />
                <ChevronRight
                  className="col-start-3 row-span-2 row-start-1 h-4 w-4 text-muted-foreground transition-colors group-hover:text-foreground sm:col-start-4 sm:row-span-1"
                  aria-hidden="true"
                />
              </button>
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
              Teams
            </h1>
            <InfoHint label="About teams">
              Everyone on a team can open every report run under it, and the
              role you give someone decides whether they can also start scans or
              invite people.
            </InfoHint>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">
            A team shares its scans.
          </p>
        </div>
        {/* No create on a plan without teams (teams-free-plan.html): the
            empty state below carries See plans instead. */}
        {!planHasNoTeams && (
          <Button
            className="h-11 shrink-0 gap-1.5 sm:h-10"
            onClick={onShowCreate}
            disabled={loading || atLimit}
            data-primary-action
            data-qa="teams-create"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            Create team
          </Button>
        )}
      </div>

      {atLimit && (
        <InlineAlert tone="warning">
          <strong className="font-semibold">
            {owned} of {teamLimit} {plural(teamLimit, "team")} on your plan.
          </strong>{" "}
          Delete or hand over a team you own to create another, or{" "}
          <Link
            href={ROUTES.PRICING}
            className="font-medium underline underline-offset-2"
          >
            see plans with more
          </Link>
          .
        </InlineAlert>
      )}

      {invitations}

      <ListSearchInput
        value={searchQuery}
        onChange={onSearchChange}
        placeholder="Search teams..."
        label="Search teams by name"
        className="flex-none sm:max-w-[360px]"
      />

      {body}

      {!loading &&
        (searchQuery && filtered.length > 0 ? (
          <p className="text-xs text-muted-foreground">
            {filtered.length} of {pluralize(teams.length, "team")} match{" "}
            {searchQuery}.
          </p>
        ) : (
          showsQuota &&
          !planHasNoTeams && (
            <p className="text-xs text-muted-foreground">
              {owned} of {teamLimit} {plural(teamLimit, "team")} on your plan.
            </p>
          )
        ))}
    </div>
  );
}
