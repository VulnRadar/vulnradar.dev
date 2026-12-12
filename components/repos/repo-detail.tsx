"use client";

import { useEffect, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { SkeletonRegion, SkeletonRow } from "@/components/shared/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Loader2,
  Lock,
  RefreshCw,
} from "lucide-react";
import { API } from "@/lib/config/client-constants";
import { ScanSummary } from "@/components/scanner/scan-summary";
import { ResultsList } from "@/components/scanner/results-list";
import { IssueDetail } from "@/components/scanner/issue-detail";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import type { V4Scan } from "@/lib/api/v4/public-types";
import { parseHistoryDetail } from "@/lib/history/detail";
import { isLegacyScanId, resolveScanAccess } from "@/lib/history/scan-access";
import { useFormatters } from "@/lib/i18n/hooks";
import { focus } from "@/lib/ui/animations";
import { cn } from "@/lib/ui/utils";
import { severityTone } from "@/components/scanner/severity-badge";
import { SEVERITY_ORDER } from "@/lib/config/client-constants";
import type { GithubRepo, GithubScanOutcome } from "./types";
import { GithubIcon } from "./github-icon";
import { createLatestRequest } from "./latest-request";
import { FileRepoIssueDialog } from "./file-issue-dialog";
import {
  aiReviewNotice,
  historyAiReviewNotice,
  type AiReviewNotice,
} from "./scan-outcome";

/**
 * A load failure with the way out attached. Both failures in here used to be
 * bare centered sentences, while the parent page pairs its own load error
 * with a Try again button: a dead end on one surface and a retry on the next
 * is the same failure told two different ways.
 */
function LoadFailure({
  message,
  onRetry,
}: {
  message: string;
  onRetry: () => void;
}) {
  const t = useTranslations("repos");
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive"
    >
      <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1">{message}</span>
      <Button
        size="sm"
        variant="outline"
        onClick={onRetry}
        className="shrink-0 border-destructive/30 bg-transparent text-destructive hover:bg-destructive/10 hover:text-destructive"
      >
        {t("tryAgain")}
      </Button>
    </div>
  );
}

interface RepoScanRow {
  id: number;
  /** Null for a scan saved a moment ago on this page, until the list reloads. */
  public_id: string | null;
  summary: ScanResult["summary"];
  findingsCount: number;
  duration: number;
  scannedAt: string;
  /** The AI review coverage the scan stored, as the route names it. */
  aiReview?: Record<string, unknown>;
  /** Parsed from aiReview, or set from the response of a scan run here. */
  notice?: AiReviewNotice | null;
}

/**
 * The dot colour of a timeline row: the worst severity the scan found, green
 * when it came back clean. The shield this row used to carry said nothing the
 * count beside it did not.
 */
function worstDot(summary: ScanResult["summary"]): string {
  const worst = SEVERITY_ORDER.find((s) => (summary[s] ?? 0) > 0);
  return worst ? severityTone(worst).solid : "bg-[hsl(var(--success))]";
}

/**
 * The id a timeline row opens by: the public id v4 takes, or the numeric one
 * for a scan saved a moment ago, which loadScanDetail turns into one.
 */
function scanKey(row: RepoScanRow): string {
  return row.public_id ?? String(row.id);
}

interface RepoDetailProps {
  repo: GithubRepo;
  onBack: () => void;
  /** `ref` is a branch, tag or commit; undefined scans the default branch. */
  onScan: (
    repoFullName: string,
    ref?: string,
  ) => Promise<GithubScanOutcome | null>;
  scanning: boolean;
}

/**
 * Per-repo scan history: a timeline of past scans of this one repo,
 * separate from the main URL-scan History page (GET /api/internal/scan/github/
 * history?repo=... only ever returns scan_type = 'github' rows, see that
 * route's comment). Replaces the old Developer-tab behavior of an
 * expandable row showing only the LAST scan's result -- this shows every
 * past scan, oldest results included.
 */
export function RepoDetail({
  repo,
  onBack,
  onScan,
  scanning,
}: RepoDetailProps) {
  const t = useTranslations("repos");
  const locale = useLocale();
  const fmt = useFormatters();
  const [scans, setScans] = useState<RepoScanRow[] | null>(null);
  const [scanRef, setScanRef] = useState("");
  const [filingIssue, setFilingIssue] = useState(false);
  const [loadingScans, setLoadingScans] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedScanId, setSelectedScanId] = useState<string | null>(null);
  const [scanDetail, setScanDetail] = useState<ScanResult | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<Vulnerability | null>(
    null,
  );
  // What the AI review covered on the scan open below, keyed by its history
  // id so a notice never lands on a different scan's findings. A scan just
  // run here takes it from the response; a past scan reopened from the
  // timeline takes it from what the route stored with the row, so a partly
  // AI-reviewed scan reads the same either way and never as a complete review.
  const [scanNotice, setScanNotice] = useState<{
    scanId: string;
    notice: AiReviewNotice;
  } | null>(null);

  // One scan opens at a time. Without this, opening scan A and then scan B
  // and having A answer last left B's row showing A's findings.
  const [detailRequest] = useState(createLatestRequest);

  const loadScans = async () => {
    setLoadingScans(true);
    setLoadError(null);
    try {
      const res = await fetch(
        `${API.SCAN_GITHUB_HISTORY}?repo=${encodeURIComponent(repo.fullName)}`,
      );
      const data = await res.json();
      if (!res.ok) {
        setLoadError(data.error || t("historyFailed"));
        return;
      }
      setScans(
        (data.scans as RepoScanRow[]).map((row) => ({
          ...row,
          notice: historyAiReviewNotice(row.aiReview ?? {}, t, locale),
        })),
      );
    } catch {
      setLoadError(t("historyOffline"));
    } finally {
      // Was a bare call after the try block, which the `return` in the
      // non-ok branch above skipped entirely: an API error left the skeleton
      // spinning forever and the error state this component already renders
      // was unreachable. `finally` runs on every exit path.
      setLoadingScans(false);
    }
  };

  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- fetch-on-repo-change plus resetting selection state, gated by repo.fullName changing; loadScans' own setState only fires after its request resolves
    loadScans();
    detailRequest.cancel();
    setDetailLoading(false);
    setSelectedScanId(null);
    setScanDetail(null);
    setSelectedIssue(null);
    setScanNotice(null);
    // oxlint-disable-next-line react-hooks/exhaustive-deps
  }, [repo.fullName]);

  useEffect(() => detailRequest.cancel, [detailRequest]);

  const loadScanDetail = async (id: string) => {
    setSelectedScanId(id);
    setSelectedIssue(null);
    setDetailLoading(true);
    setScanNotice(null);
    const { signal, isCurrent } = detailRequest.begin();
    try {
      // v4 stores the AI review coverage nowhere a Scan carries it, so the
      // notice comes from the timeline row, which the route fills from the
      // scan's own record.
      const notice = scans?.find((row) => scanKey(row) === id)?.notice ?? null;
      let publicId = id;
      if (isLegacyScanId(id)) {
        const access = await resolveScanAccess(id, signal);
        if (!isCurrent()) return;
        if (access.kind !== "ok") {
          setScanDetail(null);
          return;
        }
        publicId = access.id;
      }
      const res = await fetch(API.HISTORY_ITEM(publicId), { signal });
      if (!isCurrent()) return;
      if (!res.ok) {
        setScanDetail(null);
        return;
      }
      const data = (await res.json()) as V4Scan;
      if (!isCurrent()) return;
      setScanDetail(parseHistoryDetail(data).result);
      setScanNotice(notice ? { scanId: id, notice } : null);
    } catch {
      if (isCurrent()) setScanDetail(null);
    } finally {
      // Same defect as loadScans above: the non-ok branch returned past this,
      // leaving the detail pane loading indefinitely. A superseded request
      // leaves the flag alone: the request that replaced it owns it now.
      if (isCurrent()) setDetailLoading(false);
    }
  };

  const backToTimeline = () => {
    detailRequest.cancel();
    setDetailLoading(false);
    setSelectedScanId(null);
  };

  const handleScanClick = async () => {
    const outcome = await onScan(repo.fullName, scanRef.trim() || undefined);
    if (!outcome) return;
    // The fresh result takes the pane; a timeline row still loading must not
    // land on top of it.
    detailRequest.cancel();
    setDetailLoading(false);
    // Only add a timeline row when the scan was actually persisted. A null
    // scanHistoryId used to become id:-1, which collides as a React key on a
    // second unsaved scan and makes an un-openable row (selectedScanId null
    // also skipped the jump). The detail still shows below regardless.
    const scanHistoryId = outcome.scanHistoryId;
    const notice = aiReviewNotice(outcome, t, locale);
    const freshId = scanHistoryId != null ? String(scanHistoryId) : null;
    setScanNotice(
      freshId !== null && notice ? { scanId: freshId, notice } : null,
    );
    if (scanHistoryId != null && freshId !== null) {
      setScans((prev) => [
        {
          id: scanHistoryId,
          public_id: null,
          summary: outcome.result.summary,
          findingsCount: outcome.result.summary.total,
          duration: outcome.result.duration,
          scannedAt: outcome.result.scannedAt,
          notice,
        },
        ...(prev ?? []),
      ]);
      // Jump straight to the fresh result instead of making the user find it
      // in the timeline they just watched grow.
      setSelectedScanId(freshId);
    } else {
      // Unsaved scan: clear any prior selection so an old timeline row isn't
      // left highlighted while this fresh (un-openable) result renders.
      setSelectedScanId(null);
    }
    setScanDetail(outcome.result);
    setSelectedIssue(null);
  };

  // The finding IssueDetail is actually showing, if one is. selectedIssue on
  // its own is not that: the header's back arrow clears selectedScanId and
  // leaves the issue set, so on the timeline it would still read as open and
  // the page would be left with no h1 at all. The heading and the body both
  // read this, so the h1 is demoted for exactly as long as IssueDetail's own
  // is on screen.
  const openIssue =
    selectedScanId !== null && !detailLoading && scanDetail
      ? selectedIssue
      : null;

  const titleClass =
    "font-mono text-xl sm:text-2xl font-semibold tracking-tight text-foreground truncate min-w-0";
  const scanCount = scans?.length;

  return (
    <div className="flex flex-col gap-4">
      <button
        type="button"
        onClick={selectedScanId !== null ? backToTimeline : onBack}
        className={cn(
          "-my-1.5 inline-flex min-h-11 items-center gap-1 self-start rounded-sm text-[13.5px] font-medium text-primary hover:underline sm:min-h-0 sm:py-1.5",
          focus.ring,
        )}
      >
        <ChevronLeft className="h-4 w-4" aria-hidden="true" />
        {selectedScanId !== null ? t("backToTimeline") : t("backToRepos")}
      </button>

      <div className="min-w-0">
        {/* The repo name is the page's h1 until a finding opens. A finding's
            title is an h1 of its own (IssueDetail), and the other result
            pages drop their header when one is open; this header has to stay,
            because it carries the back link and the rescan action, so the
            name is demoted to a paragraph of the same look rather than left
            as a second h1. No text-balance: it is a no-op next to truncate's
            nowrap. */}
        <div className="flex items-center gap-2">
          {repo.private && (
            <Lock
              className="h-4 w-4 shrink-0 text-muted-foreground"
              aria-label={t("privateRepository")}
            />
          )}
          {openIssue ? (
            <p title={repo.fullName} className={titleClass}>
              {repo.fullName}
            </p>
          ) : (
            <h1 title={repo.fullName} className={titleClass}>
              {repo.fullName}
            </h1>
          )}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {scanCount !== undefined
            ? t("detailMeta", {
                description: repo.description ?? t("noDescription"),
                count: scanCount,
              })
            : (repo.description ?? t("noDescription"))}
        </p>
      </div>

      {/* A form, so Enter in the ref field starts the scan. Empty means the
          default branch (owner decision D26). */}
      <form
        className="flex w-full flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          if (!scanning) handleScanClick();
        }}
      >
        <Label htmlFor="repo-scan-ref" className="sr-only">
          {t("refLabel")}
        </Label>
        <div className="relative min-w-0 flex-1 sm:max-w-xs sm:flex-none sm:basis-80">
          <GithubIcon className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id="repo-scan-ref"
            value={scanRef}
            onChange={(e) => setScanRef(e.target.value)}
            placeholder={t("defaultBranch")}
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
            className="pl-9"
          />
        </div>
        <Button
          type="submit"
          disabled={scanning}
          data-primary-action
          className="h-11 shrink-0 gap-1.5 sm:h-10"
        >
          {scanning ? (
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          ) : (
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          )}
          {/* This sits outside the loadingScans branch below, so `scans` is
              still null while the timeline skeleton is up. The old
              `scans && scans.length > 0 ? "Rescan" : "Scan"` collapsed that
              null into "Scan", labelling a repo with a year of history as
              never scanned until the fetch landed. "Run scan" is the label
              for a history we have not read yet, and claims neither. */}
          {scans === null
            ? t("runScan")
            : scans.length > 0
              ? t("rowRescan")
              : t("rowScan")}
        </Button>
      </form>

      {selectedScanId !== null ? (
        <div className="flex flex-col gap-3">
          {detailLoading && (
            <div className="space-y-3">
              <Skeleton className="h-24 w-full rounded-lg" />
              <Skeleton className="h-40 w-full rounded-lg" />
            </div>
          )}
          {!detailLoading &&
            scanDetail &&
            (openIssue ? (
              <IssueDetail
                issue={openIssue}
                onBack={() => setSelectedIssue(null)}
              />
            ) : (
              <>
                {/* Above the findings, as in the result modal, which has
                    already announced it, so no live role here. */}
                {scanNotice && scanNotice.scanId === selectedScanId && (
                  <InlineAlert
                    tone="warning"
                    title={scanNotice.notice.title}
                    live="off"
                  >
                    {scanNotice.notice.paragraphs.map((p) => (
                      <p key={p}>{p}</p>
                    ))}
                  </InlineAlert>
                )}
                {/* The same action a saved URL scan has in its menu (owner
                    decision D27). This page only renders for a connected
                    account, so it needs no connection check of its own. */}
                <div className="flex justify-end">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setFilingIssue(true)}
                    className="gap-1.5"
                  >
                    <GithubIcon className="h-3.5 w-3.5" />
                    {t("fileAsIssue")}
                  </Button>
                </div>
                <ScanSummary result={scanDetail} hideHeader filterFindings />
                {scanDetail.findings.length > 0 ? (
                  <ResultsList
                    findings={scanDetail.findings}
                    onSelectIssue={setSelectedIssue}
                    severityFilter="none"
                  />
                ) : (
                  <EmptyState
                    tone="success"
                    size="sm"
                    title={t("nothingFound")}
                  />
                )}
              </>
            ))}
          {!detailLoading && !scanDetail && (
            <LoadFailure
              message={t("scanFindingsFailed")}
              onRetry={() => {
                if (selectedScanId !== null) loadScanDetail(selectedScanId);
              }}
            />
          )}
        </div>
      ) : loadingScans ? (
        <SkeletonRegion label={t("loadingRepoScans")}>
          <div
            data-skeleton-section="timeline"
            className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border bg-card"
          >
            {[0, 1, 2].map((i) => (
              <SkeletonRow
                key={i}
                lineHeight={16}
                lines={["8rem", "10rem"]}
                lineGap={6}
                lead={8}
                trailing={[28, 16]}
                className="px-4 py-3"
              />
            ))}
          </div>
        </SkeletonRegion>
      ) : loadError ? (
        <LoadFailure message={loadError} onRetry={loadScans} />
      ) : !scans || scans.length === 0 ? (
        <EmptyState
          size="sm"
          title={t("noScansTitle")}
          description={t("noScansBody")}
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={handleScanClick}
              disabled={scanning}
              className="gap-1.5 bg-transparent"
            >
              {scanning ? (
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
              ) : (
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {t("scanThisRepo")}
            </Button>
          }
        />
      ) : (
        <div
          data-skeleton-section="timeline"
          className="divide-y divide-border/60 overflow-hidden rounded-xl border border-border bg-card"
        >
          {scans.map((scan) => (
            <button
              key={scan.id}
              type="button"
              onClick={() => loadScanDetail(scanKey(scan))}
              className="flex items-center gap-3 w-full px-4 py-3 text-left hover:bg-muted/30 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <span
                aria-hidden
                className={cn(
                  "size-2 shrink-0 rounded-full",
                  worstDot(scan.summary),
                )}
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {t("findingsCount", { count: scan.findingsCount })}
                </p>
                <p className="text-xs text-muted-foreground">
                  {fmt.dateTime(scan.scannedAt) ?? ""}
                </p>
              </div>
              <span className="hidden sm:inline text-[11px] text-muted-foreground shrink-0 tabular-nums">
                {t("durationSeconds", {
                  seconds:
                    fmt.number(scan.duration / 1000, {
                      minimumFractionDigits: 1,
                      maximumFractionDigits: 1,
                    }) ?? "",
                })}
              </span>
              <ChevronRight
                className="h-4 w-4 text-muted-foreground shrink-0"
                aria-hidden="true"
              />
            </button>
          ))}
        </div>
      )}

      {filingIssue && selectedScanId !== null && (
        <FileRepoIssueDialog
          onOpenChange={(open) => !open && setFilingIssue(false)}
          scanId={selectedScanId}
          defaultRepo={repo.fullName}
        />
      )}
    </div>
  );
}
