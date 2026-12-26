"use client";

import { useSearchParams } from "next/navigation";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { SkeletonBlock } from "@/components/shared/skeleton";
import { UserDetailFallback } from "@/components/admin/users/user-detail-fallback";
import { AdminPanelSkeleton } from "@/components/admin/shared/panel-skeleton";
import {
  ADMIN_NAV_GROUPS,
  VALID_TABS,
  type AdminTabKey,
} from "@/components/admin/nav";
import { resolveAdminTab } from "@/components/admin/tab-aliases";
import { useTranslations } from "next-intl";

/**
 * Two exports over one shape, because a skeleton has two callers that want
 * opposite things.
 *
 * app/admin/loading.tsx renders before AdminContent exists, so it needs the
 * whole chrome. AdminContent's own pre-fetch state renders while that chrome
 * is already on screen, so drawing it again would tear down a Header the
 * operator can see. AdminSkeleton is the shell version, AdminDataSkeleton is
 * the region, and the shape below them is written once.
 *
 * What waits here is the sidebar and the panel. The sidebar is filtered by
 * callerRole, which arrives with the admin data request, and the panel is
 * whichever section ?tab= names. The title block is not waiting on anything,
 * so it is real text on the first frame in both callers.
 *
 * The one announcement is the panel's: the sidebar is decoration, so it is
 * hidden from assistive tech and the panel carries the busy region, named
 * after the section. Wrapping both in one region as well would announce the
 * same load twice.
 */
export function AdminDataSkeleton({ tab }: { tab: AdminTabKey }) {
  // ?tab=users&user=N opens an account, not the directory.
  const userParam = useSearchParams()?.get("user") ?? "";
  const account = tab === "users" && Number.parseInt(userParam, 10) > 0;
  return (
    <div className="flex flex-col gap-6 lg:flex-row">
      <aside aria-hidden className="w-full min-w-0 shrink-0 lg:w-52">
        {/* The phone layout opens with a section-picker button (42px), so on
            mobile the panel sits below it from the first frame. */}
        <div className="mb-4 lg:hidden">
          <SkeletonBlock width="100%" height={42} className="rounded-lg" />
        </div>

        {/* Group and item counts come from ADMIN_NAV_GROUPS, not from a
            hand-typed list. Permissions can only ever remove items from this,
            so the full table is the right shape to reserve. A group label is
            an 11px line at the body's line height, an item is px-2.5 py-2 at
            text-sm: 36px. */}
        <div
          data-skeleton-section="sidebar"
          className="hidden flex-col gap-5 lg:flex"
        >
          {ADMIN_NAV_GROUPS.map((group) => (
            <div key={group.label}>
              <SkeletonBlock width={64} height={16} className="mb-1.5 ml-2" />
              <div className="flex flex-col gap-0.5">
                {group.items.map((item) => (
                  <SkeletonBlock
                    key={item.key}
                    width="100%"
                    height={36}
                    className="rounded-md"
                  />
                ))}
              </div>
            </div>
          ))}
        </div>
      </aside>

      <div
        data-skeleton-section="content"
        className="flex min-w-0 flex-1 flex-col gap-6"
      >
        {/* The section the URL asked for. */}
        {account ? <UserDetailFallback /> : <AdminPanelSkeleton tab={tab} />}
      </div>
    </div>
  );
}

/**
 * The section ?tab= names, as AdminContent resolves it, or Overview. It reads
 * useSearchParams, which answers on the server as well, so the route fallback
 * draws the right section from its first HTML.
 */
export function useAdminTabFromUrl(): AdminTabKey {
  const tab = resolveAdminTab(useSearchParams()?.get("tab") ?? undefined);
  return VALID_TABS.includes(tab as AdminTabKey)
    ? (tab as AdminTabKey)
    : "overview";
}

export function AdminSkeleton() {
  const tab = useAdminTabFromUrl();
  const t = useTranslations("adminShell");
  return (
    <AppPageShell padding="py-8">
      {/* Real text, not bars: this heading and subtitle are constants in
          AdminContent, so there is nothing here for a placeholder to stand
          in for. */}
      <div className="mb-6">
        <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
          {t("page.title")}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          {t("page.subtitle")}
        </p>
      </div>

      <AdminDataSkeleton tab={tab} />
    </AppPageShell>
  );
}
