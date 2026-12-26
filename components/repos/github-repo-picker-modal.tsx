"use client";

import { useEffect, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Loader2, Lock, Search, RotateCcw } from "lucide-react";
import { EmptyState } from "@/components/shared/empty-state";
import { ListSearchInput } from "@/components/shared/list-filter-bar";
import { API } from "@/lib/config/client-constants";
import { cn } from "@/lib/ui/utils";
import { useFormatters } from "@/lib/i18n/hooks";
import type { GithubRepo, RepoScanSummary } from "./types";
import { useConfirm } from "@/components/shared/use-confirm";
import { GithubIcon } from "./github-icon";

interface GithubRepoPickerModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Full names to pre-check when the modal opens -- empty for a first-time
   *  pick, the current working set for "Edit selection". */
  initialSelected: string[];
  /** Past scans by repo, to say what removing one deletes. */
  summaries: Record<string, RepoScanSummary>;
  /** Persists the selection (PUT /api/v3/account/github/repos) and updates
   *  the caller's displayed list. Throwing keeps the modal open and shows
   *  the error inline; resolving closes it. `repos` is the full fetched
   *  list, handed back so the caller doesn't need to re-fetch it to know
   *  each selected repo's metadata. `deleteScansOf` names the removed repos
   *  whose scans go too, which the user has confirmed. */
  onConfirm: (
    selected: string[],
    repos: GithubRepo[],
    deleteScansOf: string[],
  ) => Promise<void>;
}

/**
 * GitHub's own "Install App -> select repositories" screen, adapted: fetch
 * the account's full repo list (can run into the hundreds), show it as a
 * search-filterable checklist, and only send back what's actually checked.
 * Mirrors this app's connect-then-select-what-to-sync modals
 * (components/modals/discord-profile-modal.tsx,
 * components/modals/github-profile-modal.tsx) for tone, but a repo
 * checklist with potentially hundreds of rows needs its own search and
 * bulk-select affordances those two-option modals don't.
 */
export function GithubRepoPickerModal({
  open,
  onOpenChange,
  initialSelected,
  summaries,
  onConfirm,
}: GithubRepoPickerModalProps) {
  const t = useTranslations("repos");
  const fmt = useFormatters();
  const [repos, setRepos] = useState<GithubRepo[] | null>(null);
  // Starts true, not false: loadRepos() runs from the `open` effect, which
  // fires AFTER the first committed render with open === true. On that frame
  // repos is still null, so a `false` here painted the search-miss empty state
  // ("No repo name or description contains \"\"") before the fetch had even
  // started. Nothing has been searched yet at that point; it is loading.
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState(false);
  const { confirm, confirmDialog } = useConfirm();
  const [confirmError, setConfirmError] = useState<string | null>(null);

  const loadRepos = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const res = await fetch(API.ACCOUNT_GITHUB_REPOS);
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data.error || t("pickerLoadFailed"));
        return;
      }
      setRepos(data.repos);
    } catch {
      setLoadError(t("pickerLoadFailed"));
    } finally {
      // `finally`, not a bare call after the try: the non-ok branch above
      // returns straight past that, so an API error left the spinner up
      // forever and the error state (with its Retry) was never reachable.
      setLoading(false);
    }
  };

  // Re-fetch fresh from GitHub every time the modal opens (new repos may
  // have been created since last time) and reset the checklist to
  // whatever the caller says is currently selected.
  useEffect(() => {
    if (!open) return;
    // oxlint-disable-next-line react/set-state-in-effect -- resets filter/selection state and re-fetches when the modal opens, gated on the `open` dependency so it only fires on an actual open transition, not every render
    setFilter("");
    setConfirmError(null);
    setSelected(new Set(initialSelected));
    loadRepos();
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filteredRepos = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return repos ?? [];
    return (repos ?? []).filter(
      (repo) =>
        repo.fullName.toLowerCase().includes(q) ||
        (repo.description ?? "").toLowerCase().includes(q),
    );
  }, [repos, filter]);

  const toggle = (fullName: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(fullName)) next.delete(fullName);
      else next.add(fullName);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const repo of filteredRepos) next.add(repo.fullName);
      return next;
    });
  };

  const clearAll = () => setSelected(new Set());

  const removedWithScans = initialSelected.filter(
    (name) => !selected.has(name) && summaries[name],
  );

  const handleConfirm = async () => {
    setConfirming(true);
    setConfirmError(null);
    try {
      await onConfirm(Array.from(selected), repos ?? [], removedWithScans);
      onOpenChange(false);
    } catch (err) {
      setConfirmError(
        err instanceof Error ? err.message : t("saveSelectionFailed"),
      );
    } finally {
      setConfirming(false);
    }
  };

  const selectedCount = selected.size;

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!confirming) onOpenChange(next);
      }}
    >
      <DialogContent variant="shell" size="lg" phoneSheet>
        <DialogHeader>
          <div className="flex items-center gap-3">
            <div className="h-11 w-11 rounded-full bg-foreground flex items-center justify-center shrink-0">
              <GithubIcon className="h-6 w-6 text-background" />
            </div>
            <div className="min-w-0">
              <DialogTitle>{t("selectRepos")}</DialogTitle>
              <DialogDescription>{t("pickerDescription")}</DialogDescription>
            </div>
          </div>
        </DialogHeader>

        {/* overflow-hidden, not the band's own overflow-y-auto: the repo list
            below is the scroller, so the band itself must not scroll too. */}
        <DialogBody className="flex flex-col gap-3 overflow-hidden">
          {/* flex-none: the shared field grows along a row, and this column
              would stretch it vertically instead. */}
          <ListSearchInput
            value={filter}
            onChange={setFilter}
            placeholder={t("searchPlaceholder")}
            label={t("searchLabel")}
            className="flex-none shrink-0"
            disabled={loading || !repos}
          />

          <div className="flex items-center justify-between text-xs text-muted-foreground shrink-0">
            <span>
              {repos
                ? t("pickerSelectedOf", {
                    selected: selectedCount,
                    total: repos.length,
                  })
                : t("pickerSelected", { selected: selectedCount })}
            </span>
            {/* Both were bare text-xs runs with no height and no padding, so
                the hit area was the glyphs themselves. Ghost buttons at the
                house small size give them a real target without turning a
                secondary row into two solid buttons. */}
            <div className="flex items-center gap-1 -mr-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={selectAllVisible}
                disabled={loading || filteredRepos.length === 0}
                className="px-2.5 text-xs font-medium text-primary hover:text-primary"
              >
                {filter.trim()
                  ? t("pickerSelectAllMatching")
                  : t("pickerSelectAllVisible")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={clearAll}
                disabled={selectedCount === 0}
                className="px-2.5 text-xs font-medium text-muted-foreground"
              >
                {t("pickerClear")}
              </Button>
            </div>
          </div>

          {/* One sentence when the list arrives or the search narrows it. The
              list itself is not a live region: that read every repository
              out, and again for each row a cleared search put back. Mounted
              unconditionally, since a region inserted with its first text is
              not reliably announced; the failure is announced by its alert. */}
          <p role="status" className="sr-only">
            {loading || loadError || !repos
              ? ""
              : filter.trim()
                ? t("pickerSrMatch", {
                    shown: filteredRepos.length,
                    total: repos.length,
                  })
                : t("pickerSrLoaded", { count: repos.length })}
          </p>

          {/* rounded-md, not rounded-lg: the modal panel around it is
              rounded-lg, and a child at its parent's radius fights the
              modal's own corners. */}
          <div
            aria-busy={loading}
            className="rounded-md border border-border min-h-64 flex-1 overflow-y-auto overflow-x-hidden"
          >
            {loading ? (
              <div
                role="status"
                className="flex items-center justify-center h-64 text-muted-foreground"
              >
                <Loader2 className="h-5 w-5 animate-spin" aria-hidden="true" />
                <span className="sr-only">{t("loadingRepos")}</span>
              </div>
            ) : loadError ? (
              <div className="flex flex-col items-center justify-center gap-3 h-64 px-6 text-center">
                <p role="alert" className="text-sm text-destructive">
                  {loadError}
                </p>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={loadRepos}
                  className="gap-1.5"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  {t("retry")}
                </Button>
              </div>
            ) : filteredRepos.length === 0 ? (
              // Was a sentence alone in a 256px box. Both cases have an
              // obvious next move, so both now offer it.
              <div className="flex h-64 items-center justify-center px-4">
                {repos && repos.length === 0 ? (
                  <EmptyState
                    variant="inline"
                    size="sm"
                    title={t("pickerEmptyTitle")}
                    description={t("pickerEmptyBody")}
                    action={
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={loadRepos}
                        className="gap-1.5 bg-transparent"
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        {t("pickerReload")}
                      </Button>
                    }
                  />
                ) : (
                  <EmptyState
                    variant="inline"
                    size="sm"
                    icon={Search}
                    title={t("pickerNoMatchTitle")}
                    description={t("pickerNoMatchBody", { filter })}
                    action={
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => setFilter("")}
                        className="bg-transparent"
                      >
                        {t("clearSearch")}
                      </Button>
                    }
                  />
                )}
              </div>
            ) : (
              <div className="divide-y divide-border/60">
                {filteredRepos.map((repo) => {
                  const checked = selected.has(repo.fullName);
                  return (
                    <label
                      key={repo.fullName}
                      className={cn(
                        "flex items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors",
                        checked ? "bg-primary/5" : "hover:bg-muted/30",
                      )}
                    >
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggle(repo.fullName)}
                        aria-label={t("pickerSelectRepo", {
                          repo: repo.fullName,
                        })}
                      />
                      {repo.private ? (
                        <Lock
                          className="h-3.5 w-3.5 text-muted-foreground shrink-0"
                          aria-hidden="true"
                        />
                      ) : (
                        <GithubIcon className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
                      )}
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">
                          {repo.fullName}
                        </p>
                        {repo.description && (
                          <p className="text-xs text-muted-foreground truncate">
                            {repo.description}
                          </p>
                        )}
                      </div>
                      <span className="hidden sm:inline text-[11px] text-muted-foreground shrink-0 tabular-nums">
                        {t("pickerUpdated", {
                          date: fmt.monthDay(repo.updatedAt) ?? "",
                        })}
                      </span>
                    </label>
                  );
                })}
              </div>
            )}
          </div>

          {confirmError && (
            <div
              role="alert"
              className="rounded-lg bg-destructive/10 border border-destructive/20 px-4 py-3 shrink-0"
            >
              <p className="text-sm text-destructive">{confirmError}</p>
            </div>
          )}
        </DialogBody>

        <DialogFooter>
          <Button
            variant="outline"
            onClick={() => onOpenChange(false)}
            disabled={confirming}
          >
            {t("cancel")}
          </Button>
          <Button
            // With nothing ticked this button is a bulk clear: it drops every
            // repository the account had selected, in one press, from a
            // control whose label the user may not have re-read after
            // unticking.
            onClick={() => {
              if (removedWithScans.length > 0) {
                confirm({
                  title: t("removeTitle", { count: removedWithScans.length }),
                  description: t("deleteScansBody", {
                    count: removedWithScans.reduce(
                      (sum, name) => sum + summaries[name].scanCount,
                      0,
                    ),
                  }),
                  children: (
                    <ul className="max-h-40 overflow-y-auto text-sm text-foreground">
                      {removedWithScans.map((name) => (
                        <li key={name} className="break-words py-0.5">
                          {name}
                        </li>
                      ))}
                    </ul>
                  ),
                  confirmLabel: t("removeConfirm"),
                  danger: true,
                  onConfirm: handleConfirm,
                });
              } else if (selectedCount > 0) {
                handleConfirm();
              } else {
                confirm({
                  title: t("pickerClearTitle"),
                  description: t("pickerClearBody"),
                  confirmLabel: t("pickerClearConfirm"),
                  danger: true,
                  onConfirm: handleConfirm,
                });
              }
            }}
            disabled={confirming || loading || !!loadError}
            className="gap-2"
          >
            {confirming && (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            )}
            {selectedCount > 0
              ? t("pickerLoad", { count: selectedCount })
              : t("pickerClearConfirm")}
          </Button>
        </DialogFooter>
      </DialogContent>
      {confirmDialog}
    </Dialog>
  );
}
