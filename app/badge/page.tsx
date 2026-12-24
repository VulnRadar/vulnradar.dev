"use client";

import { useState, useEffect, useRef } from "react";
import { useTranslations } from "next-intl";
// AppPageShell, the signed-in app chrome, not PublicPageShell. /badge was in
// PUBLIC_PATHS and briefly rendered the public marketing nav to match; it is a
// builder over the caller's own scan history, so it is signed-in only now (see
// lib/config/public-paths.ts) and gets the app header the rest of the account
// surface uses. The shell now stays mounted while the scans load, so the
// loading state and the loaded page cannot disagree about the top bar.
import { AppPageShell } from "@/components/shared/app-page-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { Button } from "@/components/ui/button";
import { AlertTriangle } from "lucide-react";
import { InfoHint } from "@/components/shared/info-hint";
import { InlineAlert } from "@/components/shared/inline-alert";
import { useConfirm } from "@/components/shared/use-confirm";
import { API } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { scrollBehavior } from "@/lib/ui/scroll-behavior";
import {
  BadgeScanList,
  BadgePreview,
  BadgeEmptyState,
  BadgeDataSkeleton,
  type ScanEntry,
} from "@/components/badge";

export default function BadgePage() {
  const t = useTranslations("badge");
  const [scans, setScans] = useState<ScanEntry[]>([]);
  const [loading, setLoading] = useState(true);
  // A failed load is not "nothing to badge": that state tells the user to
  // run a scan, which cannot fix a request that failed.
  const [loadFailed, setLoadFailed] = useState(false);
  // Set when the server held back URLs past its cap, so the list is not
  // mistaken for every site on file.
  const [truncatedAt, setTruncatedAt] = useState<number | null>(null);
  const [selected, setSelected] = useState<ScanEntry | null>(null);
  const [generating, setGenerating] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  // Tracks the most recently requested scan id so a slow /share response for
  // a scan the user has since clicked away from can't clobber the current
  // selection (out-of-order network responses).
  const selectionRef = useRef<number | null>(null);
  // The builder's draft lives under the preview; switching scans would throw
  // it away, so that asks first.
  const [builderDirty, setBuilderDirty] = useState(false);
  const { confirm, confirmDialog } = useConfirm();
  // Stacked below lg, the badge a tap opens is under the whole scan list, so
  // choosing one looked like nothing happened. Counted, not keyed on the
  // selection: tapping the chosen row again goes there again.
  const previewRef = useRef<HTMLDivElement>(null);
  const [picks, setPicks] = useState(0);
  useEffect(() => {
    const el = previewRef.current;
    if (
      picks === 0 ||
      !el ||
      window.matchMedia?.("(min-width: 1024px)").matches
    )
      return;
    const { top } = el.getBoundingClientRect();
    if (top >= 0 && top < window.innerHeight / 2) return;
    // Focus first and without its own scroll, which would cut the glide short.
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: "start", behavior: scrollBehavior() });
  }, [picks]);

  const fetchBadgeScans = async () => {
    setLoading(true);
    setLoadFailed(false);
    try {
      const res = await fetch(API.BADGE_SCANS);
      if (!res.ok) {
        setLoadFailed(true);
        return;
      }
      const data = await res.json();
      // The route returns { scans }. The bare-array form is still accepted
      // so a cached client or a self-hoster mid-upgrade keeps working.
      setScans(
        Array.isArray(data)
          ? data
          : Array.isArray(data?.scans)
            ? data.scans
            : [],
      );
      setTruncatedAt(data?.truncated ? data.limit : null);
    } catch {
      setLoadFailed(true);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- the initial load; the same function is the retry
    void fetchBadgeScans();
  }, []);

  function handleSelect(scan: ScanEntry) {
    if (builderDirty && scan.id !== selected?.id) {
      confirm({
        title: t("discardTitle"),
        description: t("discardBody"),
        confirmLabel: t("discardConfirm"),
        danger: true,
        onConfirm: () => void selectScan(scan),
      });
      return;
    }
    void selectScan(scan);
  }

  async function selectScan(scan: ScanEntry) {
    setPicks((n) => n + 1);
    if (scan.site_badge_token) {
      selectionRef.current = scan.id;
      setSelected(scan);
      return;
    }

    selectionRef.current = scan.id;
    setGenerating(true);
    setSelected(scan);
    try {
      const res = await fetch(API.BADGE_SITE, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ scanId: scan.id }),
      });
      const data = await res.json();
      // Ignore this response if the user has since selected a different
      // scan: applying it now would overwrite the newer selection with
      // stale data from a request that was superseded before it resolved.
      if (selectionRef.current !== scan.id) return;
      if (res.ok && data.token) {
        const updated = { ...scan, site_badge_token: data.token };
        setSelected(updated);
        setScans((prev) => prev.map((s) => (s.id === scan.id ? updated : s)));
      }
    } catch {
      // keep selected but no token
    } finally {
      if (selectionRef.current === scan.id) setGenerating(false);
    }
  }

  function handleRevoked(scanId: number) {
    // Drop the token locally rather than refetching: the list already holds
    // everything else about the scan, and the preview keys off the token, so
    // clearing it puts the panel straight back into its "generate one" state
    // without a round trip that shows a spinner over a page that is correct.
    setSelected((prev) =>
      prev && prev.id === scanId ? { ...prev, site_badge_token: null } : prev,
    );
    setScans((prev) =>
      prev.map((s) => (s.id === scanId ? { ...s, site_badge_token: null } : s)),
    );
  }

  function handleScopeChange(scope: "user" | "global") {
    setSelected((prev) => (prev ? { ...prev, site_badge_scope: scope } : prev));
    setScans((prev) =>
      prev.map((s) =>
        s.id === selected?.id ? { ...s, site_badge_scope: scope } : s,
      ),
    );
  }

  return (
    <AppPageShell padding="py-8 sm:py-10">
      {/* Static, so it prints on the first frame rather than as grey bars:
          the fetch below decides what goes under this header, not whether
          the page has one. */}
      <header className="mb-6 max-w-2xl">
        <div className="flex items-center gap-2">
          <h1 className="text-xl sm:text-2xl font-semibold tracking-tight text-balance text-foreground">
            {t("heading")}
          </h1>
          <InfoHint label={t("aboutUpdates")}>{t("aboutUpdatesBody")}</InfoHint>
        </div>
        <p className="text-muted-foreground mt-2 leading-relaxed">
          {t("intro")}
        </p>
      </header>

      {loading ? (
        <BadgeDataSkeleton />
      ) : loadFailed ? (
        <EmptyState
          icon={AlertTriangle}
          tone="error"
          title={t("loadFailedTitle")}
          description={t("loadFailedBody")}
          action={
            <Button variant="outline" size="sm" onClick={fetchBadgeScans}>
              {t("tryAgain")}
            </Button>
          }
        />
      ) : scans.length === 0 ? (
        <BadgeEmptyState />
      ) : (
        <div className="flex flex-col gap-6">
          {truncatedAt !== null && (
            <InlineAlert tone="info" live="off">
              {t("truncated", { count: truncatedAt })}
            </InlineAlert>
          )}
          {/* The scan list is the page's first step, so on a phone it comes
              first; from lg it is the right rail, as mocked. */}
          <div className="grid grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
            <div
              ref={previewRef}
              tabIndex={-1}
              role="group"
              aria-label={t("previewTitle")}
              className={cn(
                "min-w-0 scroll-mt-4 outline-hidden lg:order-first max-lg:order-last",
                // Room to scroll it to the top while the badge is loading.
                selected && "max-lg:min-h-[calc(100dvh-10rem)]",
              )}
            >
              <BadgePreview
                selected={selected}
                token={selected?.site_badge_token ?? null}
                generating={generating}
                onScopeChange={handleScopeChange}
                onRevoked={handleRevoked}
                onDirtyChange={setBuilderDirty}
              />
            </div>
            <div className="lg:order-last max-lg:order-first">
              <BadgeScanList
                scans={scans}
                selected={selected}
                searchQuery={searchQuery}
                onSearchChange={setSearchQuery}
                onSelect={handleSelect}
              />
            </div>
          </div>
        </div>
      )}
      {confirmDialog}
    </AppPageShell>
  );
}
