"use client";

import { useState, useEffect } from "react";
import { ArrowRight, Check, Loader2, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { ModalShell } from "@/components/ui/modal-shell";
import { cn } from "@/lib/ui/utils";
import { useAuth } from "@/components/providers/auth-provider";
import { getCrawlPageSelectionLimit } from "@/lib/billing/crawl-page-limits";
import { BILLING_ENABLED } from "@/lib/config/client-constants";

interface CrawlUrlSelectorProps {
  urls: string[];
  isLoading: boolean;
  onConfirm: (selectedUrls: string[]) => void;
  onCancel: () => void;
}

const FOCUS_RING =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring";

function getPath(url: string) {
  try {
    const u = new URL(url);
    return u.pathname + u.search || "/";
  } catch {
    return url;
  }
}

function getHostname(url: string) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

export function CrawlUrlSelector({
  urls,
  isLoading,
  onConfirm,
  onCancel,
}: CrawlUrlSelectorProps) {
  const t = useTranslations("scanForm");
  const { me } = useAuth();
  // Per-plan cap on how many pages the user may SELECT to scan. Same source the
  // server route enforces (lib/billing/crawl-page-limits.ts), so the two never
  // disagree. Billing off (self-hosted) means no cap.
  const selectionLimit = BILLING_ENABLED
    ? getCrawlPageSelectionLimit(me?.plan)
    : Number.POSITIVE_INFINITY;
  const isCapped = Number.isFinite(selectionLimit);
  const maxSelectable = Math.min(urls.length, selectionLimit);

  const [selected, setSelected] = useState<Set<string>>(
    () => new Set(urls.slice(0, maxSelectable)),
  );
  const [filter, setFilter] = useState("");

  // Select up to the plan cap by default as URLs arrive from discovery.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- syncs local selection state from a changed prop
    setSelected(new Set(urls.slice(0, maxSelectable)));
  }, [urls, maxSelectable]);

  const allSelectableSelected =
    selected.size >= maxSelectable && maxSelectable > 0;
  const atCap = selected.size >= selectionLimit;
  const noneSelected = selected.size === 0;

  function toggleUrl(url: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(url)) {
        next.delete(url);
      } else {
        // At the plan cap: refuse to add more (the row is also disabled below).
        if (next.size >= selectionLimit) return prev;
        next.add(url);
      }
      return next;
    });
  }

  const filtered = filter
    ? urls.filter((u) => u.toLowerCase().includes(filter.toLowerCase()))
    : urls;

  const hostname = urls.length > 0 ? getHostname(urls[0]) : "";

  return (
    // The parent only mounts this while the crawl gate is up, so `open` is
    // constant: ModalShell owns the scrim, the panel, the close chip and the
    // focus/Escape handling that useModalA11y used to be wired up by hand here.
    <ModalShell
      open
      onClose={onCancel}
      title={t("crawlPickTitle")}
      description={
        isLoading
          ? t("crawlCrawling", { host: hostname || t("crawlEntryPage") })
          : t("crawlFound", { count: urls.length, host: hostname })
      }
      size="md"
      // p-0 and a flex column so the filter bar and the plan-cap notice stay
      // pinned, run to the panel edge, and only the list under them scrolls.
      bodyClassName="flex flex-col p-0"
      footer={
        <>
          <span className="text-xs tabular-nums text-muted-foreground sm:mr-auto sm:self-center">
            {isCapped && urls.length > selectionLimit
              ? t("crawlSelectedMax", {
                  selected: selected.size,
                  total: urls.length,
                  max: selectionLimit,
                })
              : t("crawlSelected", {
                  selected: selected.size,
                  total: urls.length,
                })}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              onClick={onCancel}
              className="h-8 bg-transparent"
            >
              {t("crawlCancel")}
            </Button>
            <Button
              size="sm"
              onClick={() => onConfirm(Array.from(selected))}
              disabled={noneSelected || isLoading}
              className="h-8 gap-1.5"
            >
              {t("crawlScanPages", { count: selected.size })}
              <ArrowRight aria-hidden className="h-3.5 w-3.5" />
            </Button>
          </div>
        </>
      }
    >
      {isLoading && (
        <div className="flex flex-col items-center gap-2 py-12">
          <Loader2 aria-hidden className="h-5 w-5 animate-spin text-primary" />
          <p className="text-sm text-muted-foreground">{t("crawlFollowing")}</p>
          <p className="font-mono text-xs tabular-nums text-muted-foreground/60">
            {t("crawlFoundSoFar", { count: urls.length })}
          </p>
        </div>
      )}

      {!isLoading && urls.length > 0 && (
        <>
          <div className="flex items-center gap-2 border-b border-border bg-muted/30 px-3 py-2">
            <div className="relative flex-1">
              <Search
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                placeholder={t("crawlFilterPlaceholder")}
                value={filter}
                onChange={(e) => setFilter(e.target.value)}
                aria-label={t("crawlFilterAria")}
                className="h-7 w-full rounded-md border border-border bg-background pl-7 pr-2 text-base sm:text-xs text-foreground placeholder:text-muted-foreground focus-visible:outline-hidden focus-visible:border-foreground/35"
              />
            </div>
            <button
              type="button"
              onClick={() =>
                setSelected(
                  allSelectableSelected
                    ? new Set()
                    : new Set(urls.slice(0, maxSelectable)),
                )
              }
              className={cn(
                "min-h-6 shrink-0 rounded-md px-2 text-xs font-medium text-primary transition-colors hover:bg-primary/10",
                FOCUS_RING,
              )}
            >
              {allSelectableSelected ? t("crawlClearAll") : t("crawlSelectAll")}
            </button>
          </div>

          {isCapped && urls.length > selectionLimit && (
            <div className="border-b border-border bg-primary/5 px-3 py-1.5 text-[11px] leading-relaxed text-muted-foreground">
              {t("crawlPlanCap", { limit: selectionLimit })}
            </div>
          )}

          <ul className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {filtered.map((url, i) => {
              const isChecked = selected.has(url);
              return (
                <li key={url}>
                  <button
                    type="button"
                    onClick={() => toggleUrl(url)}
                    aria-pressed={isChecked}
                    disabled={!isChecked && atCap}
                    className={cn(
                      "flex w-full items-center gap-2.5 rounded-md px-2.5 py-1.5 text-left transition-colors hover:bg-muted/60",
                      !isChecked &&
                        atCap &&
                        "cursor-not-allowed opacity-40 hover:bg-transparent",
                      FOCUS_RING,
                    )}
                  >
                    <span
                      aria-hidden
                      className={cn(
                        "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-md border",
                        isChecked
                          ? "border-primary bg-primary text-primary-foreground"
                          : "border-border",
                      )}
                    >
                      {isChecked && (
                        <Check className="h-2.5 w-2.5" strokeWidth={3} />
                      )}
                    </span>
                    <span
                      className={cn(
                        "min-w-0 flex-1 truncate font-mono text-xs",
                        isChecked ? "text-foreground" : "text-muted-foreground",
                      )}
                    >
                      {getPath(url)}
                    </span>
                    {i === 0 && !filter && (
                      <span className="shrink-0 text-[10px] uppercase tracking-wide text-muted-foreground">
                        {t("crawlEntry")}
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
            {filtered.length === 0 && (
              <li className="py-6 text-center text-xs text-muted-foreground">
                {t("crawlNoMatch", { filter })}
              </li>
            )}
          </ul>
        </>
      )}
    </ModalShell>
  );
}
