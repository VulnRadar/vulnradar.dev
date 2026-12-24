"use client";

import { useSearchParams } from "next/navigation";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock } from "@/components/shared/skeleton";
import {
  TeamDetailSkeleton,
  TeamsSkeleton,
} from "@/components/teams/teams-skeleton";

/**
 * /teams?team=<id> opens one team, so its fallback is what the page draws
 * while that team resolves. useSearchParams answers on the server too, so the
 * first HTML is already the right one.
 */
export default function Loading() {
  return useSearchParams()?.get("team") ? (
    <TeamDetailRouteSkeleton />
  ) : (
    <TeamsSkeleton />
  );
}

/** The Back to teams control, then the team. */
function TeamDetailRouteSkeleton() {
  return (
    <AppPageShell className="flex flex-col gap-5">
      <div className="flex flex-col gap-4">
        <SkeletonBlock width={136} className="h-11 sm:h-8" />
        <TeamDetailSkeleton />
      </div>
    </AppPageShell>
  );
}
