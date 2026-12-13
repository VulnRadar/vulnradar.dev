"use client";

import { useEffect, useMemo, useState } from "react";
import { API, hasTeamPermission } from "@/lib/config/client-constants";
import { useClientConfig } from "@/lib/hooks/use-client-config";

export interface TeamOption {
  id: number;
  name: string;
  role: string;
  /** How many people the team has, for a picker that says who would gain
   *  access. Absent from callers that never read it. */
  memberCount?: number;
}

export interface AssignableTeamsResult {
  /**
   * Teams whose role grants "manage_scans" -- the client-side mirror of
   * getAssignableTeamIds (lib/auth/team-resource-access.ts), which is what
   * every teamId PATCH validates against. Offering anything else would be a
   * control whose only outcome is a 400.
   */
  assignable: TeamOption[];
  /**
   * Every team the caller belongs to, viewer roles included. Only used to put
   * a name on a resource that is already assigned to a team the caller can no
   * longer assign to, so the picker reads "Platform" instead of going blank
   * and implying the resource is personal.
   */
  all: TeamOption[];
  /** False until the answer is known. "No teams" and "not fetched yet" are
   *  different facts, and a picker must not render the second as the first. */
  loaded: boolean;
}

const NO_TEAMS: TeamOption[] = [];

/**
 * How long one answer from GET /api/v3/teams is reused by a caller that asks
 * for `share`. Every scan result view asks for the caller's teams once its menu
 * opens, so browsing ten scans used to be ten identical requests; a minute
 * covers that. Only that caller shares: the team pickers in the profile tabs
 * ask fresh each time they mount, so a team created or joined on /teams a
 * moment ago is in them. shortcut: a plain time limit, not invalidated by a
 * team change made in this tab; add one if teams are ever edited from a
 * surface that stays mounted beside a result.
 */
const TEAMS_TTL_MS = 60_000;

let cached: { at: number; teams: Promise<TeamOption[]> } | null = null;

/** Forgets the shared answer. Tests only. */
export function resetAssignableTeamsCache(): void {
  cached = null;
}

function loadTeams(share: boolean): Promise<TeamOption[]> {
  if (share && cached && Date.now() - cached.at < TEAMS_TTL_MS) {
    return cached.teams;
  }
  const forget = () => {
    if (cached?.teams === teams) cached = null;
  };
  const teams: Promise<TeamOption[]> = fetch(API.TEAMS)
    .then((res) => {
      // A 403 or 500 is not "no teams": it is not remembered, so the next look
      // asks again instead of hiding the team control for a minute.
      if (!res.ok) {
        forget();
        return { teams: [] };
      }
      return res.json();
    })
    .then((data: { teams?: (TeamOption & { member_count?: number })[] }) =>
      (data.teams ?? []).map((team) => ({
        id: team.id,
        name: team.name,
        role: team.role,
        memberCount: team.member_count ?? 0,
      })),
    )
    .catch(() => {
      // A failed load is not remembered, so the next look asks again.
      forget();
      return NO_TEAMS;
    });
  if (share) cached = { at: Date.now(), teams };
  return teams;
}

/**
 * The caller's teams, split into the ones they may assign a resource to and
 * the ones they merely belong to.
 *
 * Reuses GET /api/v3/teams rather than adding an endpoint: it already returns
 * the caller's membership row per team, including `role`, which is the only
 * thing the assignable/not split turns on. It returns more than this needs
 * (owner details, member counts, plan limits) and that is fine.
 *
 * Nothing is requested when FEATURE_TEAMS is off, because every /api/v3/teams
 * route answers 403 in that case and the answer is already known. `enabled`
 * lets a caller hold the request until the answer is wanted (the scan actions
 * menu asks when it is first opened, not when a result renders). `share`
 * reuses one answer for a minute across callers (see TEAMS_TTL_MS).
 */
export function useAssignableTeams({
  enabled = true,
  share = false,
}: { enabled?: boolean; share?: boolean } = {}): AssignableTeamsResult {
  const { featureTeams, loaded: configLoaded } = useClientConfig();
  const [teams, setTeams] = useState<TeamOption[] | null>(null);

  useEffect(() => {
    if (!enabled || !configLoaded || !featureTeams) return;
    let cancelled = false;
    loadTeams(share).then((answer) => {
      if (!cancelled) setTeams(answer);
    });
    return () => {
      cancelled = true;
    };
  }, [enabled, share, configLoaded, featureTeams]);

  return useMemo(() => {
    const all = teams ?? NO_TEAMS;
    return {
      all,
      assignable: all.filter((team) =>
        hasTeamPermission(team.role, "manage_scans"),
      ),
      loaded: teams !== null || (configLoaded && !featureTeams),
    };
  }, [teams, configLoaded, featureTeams]);
}
