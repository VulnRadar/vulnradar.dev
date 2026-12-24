"use client";

import { Check, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { EmptyState } from "@/components/shared/empty-state";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { UrlDisplay } from "@/components/shared/url-display";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import { useNow } from "@/lib/ui/clock";
import { focus } from "@/lib/ui/animations";
import {
  type ScanEntry,
  getSeverityColor,
  getSeverityDot,
  getSeverityLabelKey,
  parseUrl,
} from "./badge-types";

interface BadgeScanListProps {
  scans: ScanEntry[];
  selected: ScanEntry | null;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  onSelect: (scan: ScanEntry) => void;
}

/**
 * Select a scan: the page's right rail, one panel with its title, the search
 * field and the rows. A row is the rating as a dot and a word (the dot comes
 * from the same rating row as the word), the URL, and when it was scanned.
 */
export function BadgeScanList({
  scans,
  selected,
  searchQuery,
  onSearchChange,
  onSelect,
}: BadgeScanListProps) {
  const t = useTranslations("badge");
  const fmt = useFormatters();
  const now = useNow();
  const filteredScans = scans.filter((s) => {
    if (!searchQuery) return true;
    const { subdomain, host, path } = parseUrl(s.url);
    const full = [subdomain, host, path].filter(Boolean).join("");
    return full.toLowerCase().includes(searchQuery.toLowerCase());
  });

  return (
    <section
      data-skeleton-section="scan-list"
      className="overflow-hidden rounded-xl border border-border bg-card"
    >
      <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold tracking-tight text-foreground">
          {t("selectScan")}
        </h2>
        <span className="text-xs text-muted-foreground">
          {t("scanCount", { count: scans.length })}
        </span>
      </header>

      {/* Unconditional, like every other list page. Gating it on the scan
          count meant the control appeared and vanished as the list grew, with
          nothing to explain the absence. flex-none because this sits in a
          COLUMN, where the field's default flex-1 would stretch it. */}
      <div className="border-b border-border px-4 py-3">
        <ListSearchInput
          value={searchQuery}
          onChange={onSearchChange}
          placeholder={t("searchPlaceholder")}
          label={t("searchLabel")}
          className="flex-none"
        />
      </div>

      <div
        data-skeleton-varies="rows"
        className="max-h-[440px] divide-y divide-border/50 overflow-y-auto"
      >
        {filteredScans.length === 0 ? (
          <EmptyState
            variant="inline"
            size="sm"
            icon={Search}
            title={t("noMatchTitle")}
            description={t("noMatchBody", { query: searchQuery })}
            action={
              <Button
                variant="outline"
                size="sm"
                onClick={() => onSearchChange("")}
                className="bg-transparent"
              >
                {t("clearSearch")}
              </Button>
            }
          />
        ) : (
          filteredScans.map((scan) => {
            const isSelected = selected?.id === scan.id;
            return (
              <button
                key={scan.id}
                type="button"
                onClick={() => onSelect(scan)}
                aria-pressed={isSelected}
                data-url={scan.url}
                className={cn(
                  "flex min-h-11 w-full items-center gap-3 px-4 py-3 text-left transition-colors",
                  focus.ring,
                  isSelected
                    ? "bg-primary/10 shadow-[inset_3px_0_0_hsl(var(--primary))]"
                    : "hover:bg-muted/50",
                )}
              >
                <div className="flex min-w-0 flex-1 flex-col">
                  <UrlDisplay url={scan.url} size="md" />
                  <span className="text-xs text-muted-foreground">
                    {fmt.relativeTime(scan.scanned_at, now) ?? ""}
                  </span>
                </div>
                <span
                  className={cn(
                    "flex shrink-0 items-center gap-1.5 text-xs font-semibold",
                    getSeverityColor(scan),
                  )}
                >
                  <span
                    aria-hidden
                    className={cn("size-2 rounded-full", getSeverityDot(scan))}
                  />
                  {t(getSeverityLabelKey(scan))}
                </span>
                {isSelected && (
                  <Check
                    aria-hidden
                    className="h-4 w-4 shrink-0 text-primary"
                  />
                )}
              </button>
            );
          })
        )}
      </div>
    </section>
  );
}
