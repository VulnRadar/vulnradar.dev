"use client";

import { createContext, useContext, type ReactNode } from "react";
import type { TeamsSeedData } from "@/lib/teams/first-paint-seed";
import { TeamInvitations } from "./team-invitations";

const Seed = createContext<TeamsSeedData | null>(null);

/** What the server knows about this account's teams, for the loading picture. */
export function TeamsSeed({
  value,
  children,
}: {
  value: TeamsSeedData | null;
  children: ReactNode;
}) {
  return <Seed value={value}>{children}</Seed>;
}

export const useTeamsSeed = () => useContext(Seed);

/** The invitations panel before its request answers, switched off. */
export function SeededInvitations() {
  const seed = useContext(Seed);
  if (!seed?.invitations.length) return null;
  return (
    <div inert>
      <TeamInvitations
        invitations={seed.invitations}
        busyId={null}
        onAccept={() => {}}
        onDecline={() => {}}
      />
    </div>
  );
}
