"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import { useTranslations } from "next-intl";
import { CircleAlert } from "lucide-react";
import { PublicPageShell } from "@/components/shared/public-page-shell";
import { AppPageShell } from "@/components/shared/app-page-shell";
import { InfoHint } from "@/components/shared/info-hint";
import { hasCachedSignIn } from "@/components/shared/auth-cache-client";
import { SkeletonBlock, SkeletonRegion } from "@/components/shared/skeleton";
import { PaginationControl } from "@/components/ui/pagination-control";
import { HistoryViewTabs } from "@/components/history/history-view-tabs";
import { useAuth } from "@/components/providers/auth-provider";
import {
  PublicScansTable,
  PublicScansEmptyState,
} from "@/components/public-scans";
import type { PublicScan } from "@/components/public-scans/public-scans-types";
import { API } from "@/lib/config/client-constants";
import {
  getQueryParamInt,
  QUERY_CHANGE_EVENT,
  setQueryParam,
  useQuerySeededState,
} from "@/lib/ui/url-state";

const PAGE_SIZE = 20;

// Nothing ever changes after mount, so there is nothing to subscribe to. Only
// the pair of snapshots matters: the server and the hydration pass read
// `false`, every later render reads `true`.
const subscribeNever = () => () => {};

/**
 * PublicScansTable while the list loads: the column-header band from md up and
 * rows that stack into a URL over a verdict, a findings line and a who-and-when
 * line on a phone, then become the four-track grid at md. The 3px rail is the
 * real row's.
 */
function PublicScansTableSkeleton() {
  const t = useTranslations("loading");
  return (
    <SkeletonRegion label={t("publicScans")}>
      <div
        data-skeleton-section="table"
        className="overflow-hidden rounded-xl border border-border bg-card"
      >
        <div className="hidden gap-4 border-b border-border bg-muted/30 px-4 py-2.5 md:grid md:grid-cols-[minmax(0,1fr)_110px_150px_130px]">
          <SkeletonBlock width={32} height={16} />
          <SkeletonBlock width={48} height={16} />
          <SkeletonBlock width={56} height={16} />
          <SkeletonBlock width={72} height={16} className="justify-self-end" />
        </div>
        <div className="divide-y divide-border">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className="flex flex-col gap-2.5 border-l-2 border-transparent py-3.5 pl-4 pr-4 md:grid md:grid-cols-[minmax(0,1fr)_110px_150px_130px] md:items-center md:gap-4"
            >
              <SkeletonBlock width="55%" height={20} />
              <SkeletonBlock width={56} height={16} />
              <div className="flex items-center gap-1">
                <SkeletonBlock width={36} height={20} />
                <SkeletonBlock width={36} height={20} />
              </div>
              <div className="flex items-center justify-between gap-2 md:flex-col md:items-end md:justify-center md:gap-0.5">
                <SkeletonBlock width={72} height={16} />
                <SkeletonBlock width={64} height={16} />
              </div>
            </div>
          ))}
        </div>
      </div>
    </SkeletonRegion>
  );
}

export default function PublicScansPage() {
  const t = useTranslations("publicScans");
  const { me, isLoading: authLoading } = useAuth();
  const isLoggedIn = !!me?.userId;
  const [scans, setScans] = useState<PublicScan[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);
  const [currentPage, setCurrentPage] = useQuerySeededState(
    () => getQueryParamInt("page") ?? 1,
    1,
  );

  const handlePageChange = useCallback(
    (page: number) => {
      setCurrentPage(page);
      setQueryParam("page", page > 1 ? String(page) : null, { replace: true });
    },
    [setCurrentPage],
  );

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setLoading(true);
      setFailed(false);
      try {
        const res = await fetch(
          `${API.PUBLIC_SCANS}?page=${currentPage}&limit=${PAGE_SIZE}`,
        );
        if (!res.ok) {
          if (!cancelled) setFailed(true);
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        setScans(data.scans || []);
        setTotal(data.total || 0);
        const pages = data.totalPages || 1;
        setTotalPages(pages);
        // A stale/deep-linked ?page= past the last page returns no rows and the
        // pagination control (rendered only when scans exist) disappears,
        // stranding the user. Clamp back to the last valid page.
        if (currentPage > pages) handlePageChange(pages);
      } catch {
        if (!cancelled) setFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [currentPage, handlePageChange]);

  // Keeps currentPage in sync with browser back/forward on ?page=.
  useEffect(() => {
    const syncPageFromUrl = () => setCurrentPage(getQueryParamInt("page") ?? 1);
    const onChange = (e: Event) => {
      const detail = (e as CustomEvent<{ key: string }>).detail;
      if (detail.key === "page") syncPageFromUrl();
    };
    window.addEventListener(QUERY_CHANGE_EVENT, onChange);
    window.addEventListener("popstate", syncPageFromUrl);
    return () => {
      window.removeEventListener(QUERY_CHANGE_EVENT, onChange);
      window.removeEventListener("popstate", syncPageFromUrl);
    };
  }, [setCurrentPage]);

  const mounted = useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
  const showAppNav = mounted && (authLoading ? hasCachedSignIn() : isLoggedIn);

  // This page is the fourth tab of the app's History strip (My History,
  // Assets, Attack Surface, Public Scans) and the only one a guest can reach.
  // Sending a signed-in reader here through the public nav meant the top bar
  // changed identity on one tab out of four, which is the same complaint that
  // took the auth swap out of PublicPageShell, pointing the other way. So this
  // single page picks its shell instead: app chrome for a reader who is inside
  // the app, public chrome for the visitor the page exists to serve.
  //
  // Resolved after mount, never in a useState initializer. The initializer is
  // what previously made the client's first render disagree with the server
  // HTML for anyone holding a session, and hydration then discarded it. First
  // paint therefore matches the server, and the cached hint only stands in for
  // the brief window before /auth/me answers.
  const body = (
    <div className="flex flex-col gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3 pb-2 pt-2 sm:pt-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
              {t("title")}
            </h1>
            <InfoHint label={t("aboutLabel")}>{t("aboutBody")}</InfoHint>
          </div>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {t("subtitle")}
          </p>
        </div>
        {!loading && total > 0 && (
          <p className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {t("listed", { count: total })}
          </p>
        )}
      </div>

      {/* Under the title, matching /assets and /attack-surface. Two of the
          four tabs in this strip used to render it above the h1, which puts
          nav chrome ahead of the thing that names the page, and made the same
          strip sit at two different heights depending on which tab you were on.

          This is the one page in the set an anonymous visitor can reach, and
          the other three all bounce a guest to /login. Three of four tabs
          being traps for exactly the audience the page exists to serve is
          worse than no tab strip, so a signed-out visitor does not get one. */}
      {/* The same cached answer that picks the shell, so the tabs are there
          while /auth/me is still on its way and the table does not drop. */}
      {showAppNav && <HistoryViewTabs />}

      {loading && <PublicScansTableSkeleton />}

      {!loading && failed && (
        <div className="flex flex-col items-center gap-3 py-16 text-center">
          <CircleAlert aria-hidden className="h-6 w-6 text-destructive" />
          <p className="text-sm text-muted-foreground">{t("loadFailed")}</p>
        </div>
      )}

      {!loading && !failed && scans.length === 0 && <PublicScansEmptyState />}

      {!loading && !failed && scans.length > 0 && (
        <>
          <PublicScansTable scans={scans} />
          <PaginationControl
            currentPage={currentPage}
            totalPages={totalPages}
            onPageChange={handlePageChange}
          />
        </>
      )}
    </div>
  );

  return showAppNav ? (
    <AppPageShell maxWidth="max-w-6xl" padding="py-6 sm:py-8">
      {body}
    </AppPageShell>
  ) : (
    <PublicPageShell
      badge={t("badge")}
      maxWidth="max-w-6xl"
      padding="py-6 sm:py-8"
    >
      {body}
    </PublicPageShell>
  );
}
