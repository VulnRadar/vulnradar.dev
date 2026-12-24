"use client";

import {
  ReposConnectHero,
  useReposNotConnected,
} from "@/components/repos/repos-connect";
import { ReposSkeleton } from "@/components/repos/repos-skeleton";
import { AppPageShell } from "@/components/shared/app-page-shell";

export default function Loading() {
  // Nothing to wait for when there is no connection: the page is this.
  if (useReposNotConnected()) {
    return (
      <AppPageShell className="flex flex-col gap-5">
        <ReposConnectHero />
      </AppPageShell>
    );
  }
  return <ReposSkeleton />;
}
