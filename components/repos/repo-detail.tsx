"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { EmptyState } from "@/components/shared/empty-state";
import { InlineAlert } from "@/components/shared/inline-alert";
import {
  AlertTriangle,
  ArrowLeft,
  ChevronRight,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
} from "lucide-react";
import { API } from "@/lib/config/client-constants";
import { ScanSummary } from "@/components/scanner/scan-summary";
import { ResultsList } from "@/components/scanner/results-list";
import { IssueDetail } from "@/components/scanner/issue-detail";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import { mapHistoryDetailResponse } from "@/lib/scanner/history-detail";
import { formatDateTime } from "@/lib/ui/format-date";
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
        Try again
      </Button>
    </div>
  );
}

interface RepoScanRow {
  id: number;
  summary: ScanResult["summary"];
  findingsCount: number;
  duration: number;
  scannedAt: string;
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
 * separate from the main URL-scan History page (GET /api/v3/scan/github/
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
  const [scans, setScans] = useState<RepoScanRow[] | null>(null);
  const [scanRef, setScanRef] = useState("");
  const [filingIssue, setFilingIssue] = useState(false);
  const [loadingScans, setLoadingScans] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedScanId, setSelectedScanId] = useState<number | null>(null);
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
    scanId: number;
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
        setLoadError(
          data.error || "This repo's scan history could not be loaded.",
        );
        return;
      }
      setScans(data.scans);
    } catch {
      setLoadError(
        "Could not reach the server to load this repo's scan history.",
      );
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

  const loadScanDetail = async (id: number) => {
    setSelectedScanId(id);
    setSelectedIssue(null);
    setDetailLoading(true);
    setScanNotice(null);
    const { signal, isCurrent } = detailRequest.begin();
    try {
      const res = await fetch(API.HISTORY_ITEM(id), { signal });
      if (!isCurrent()) return;
      if (!res.ok) {
        setScanDetail(null);
        return;
      }
      const data = await res.json();
      if (!isCurrent()) return;
      setScanDetail(mapHistoryDetailResponse(data));
      const notice = historyAiReviewNotice(data);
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
    const notice = aiReviewNotice(outcome);
    setScanNotice(
      scanHistoryId != null && notice
        ? { scanId: scanHistoryId, notice }
        : null,
    );
    if (scanHistoryId != null) {
      setScans((prev) => [
        {
          id: scanHistoryId,
          summary: outcome.result.summary,
          findingsCount: outcome.result.summary.total,
          duration: outcome.result.duration,
          scannedAt: outcome.result.scannedAt,
        },
        ...(prev ?? []),
      ]);
      // Jump straight to the fresh result instead of making the user find it
      // in the timeline they just watched grow.
      setSelectedScanId(scanHistoryId);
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

  return (
    <div className="flex flex-col gap-4">
      {/* flex-wrap: the back button, the visibility glyph, the repo name and
          the Run scan button together needed more than a 320px screen has, so
          the H1 was down to about 180px and a normal org/repo pair clipped in
          the page's own title. The scan button drops to its own line first. */}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="icon"
          variant="ghost"
          className="h-11 w-11 shrink-0 sm:h-9 sm:w-9"
          onClick={selectedScanId !== null ? backToTimeline : onBack}
          aria-label={
            selectedScanId !== null ? "Back to timeline" : "Back to repos"
          }
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        </Button>
        {repo.private ? (
          <Lock
            className="h-4 w-4 text-muted-foreground shrink-0"
            aria-hidden="true"
          />
        ) : (
          <GithubIcon className="h-4 w-4 text-muted-foreground shrink-0" />
        )}
        {/* Tier B, the same size the repo list's own H1 uses. At text-lg the
            title shrank the moment you drilled into a repo. */}
        {/* No text-balance: it is a no-op next to truncate's nowrap.

            The repo name is the page's h1 until a finding opens. A finding's
            title is an h1 of its own (IssueDetail), and the other result
            pages drop their header when one is open; this header has to stay,
            because it carries the back button and the rescan action, so the
            name is demoted to a paragraph of the same look rather than left
            as a second h1. */}
        {openIssue ? (
          <p
            title={repo.fullName}
            className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground truncate flex-1 min-w-0"
          >
            {repo.fullName}
          </p>
        ) : (
          <h1
            title={repo.fullName}
            className="text-xl sm:text-2xl font-semibold tracking-tight text-foreground truncate flex-1 min-w-0"
          >
            {repo.fullName}
          </h1>
        )}
        {/* A form, so Enter in the ref field starts the scan; its own line on a
            phone, so the repo name keeps the first. Empty means the
            default branch (owner decision D26). */}
        <form
          className="flex w-full items-center gap-2 sm:w-auto sm:shrink-0"
          onSubmit={(e) => {
            e.preventDefault();
            if (!scanning) handleScanClick();
          }}
        >
          <Label
            htmlFor="repo-scan-ref"
            className="text-xs font-normal text-muted-foreground"
          >
            Ref
          </Label>
          <Input
            id="repo-scan-ref"
            value={scanRef}
            onChange={(e) => setScanRef(e.target.value)}
            placeholder="Default branch"
            maxLength={255}
            autoComplete="off"
            spellCheck={false}
            className="h-9 min-w-0 flex-1 sm:w-44 sm:flex-none"
          />
          <Button
            type="submit"
            size="sm"
            variant="outline"
            disabled={scanning}
            className="gap-1.5 shrink-0"
          >
            {scanning ? (
              <Loader2
                className="h-3.5 w-3.5 animate-spin"
                aria-hidden="true"
              />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {/* This sits outside the loadingScans branch below, so `scans` is
              still null while the timeline skeleton is up. The old
              `scans && scans.length > 0 ? "Rescan" : "Scan"` collapsed that
              null into "Scan", labelling a repo with a year of history as
              never scanned until the fetch landed. "Run scan" is the label
              for a history we have not read yet, and claims neither. */}
            {scans === null ? "Run scan" : scans.length > 0 ? "Rescan" : "Scan"}
          </Button>
        </form>
      </div>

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
                    File as GitHub issue
                  </Button>
                </div>
                <ScanSummary result={scanDetail} hideHeader />
                {scanDetail.findings.length > 0 ? (
                  <ResultsList
                    findings={scanDetail.findings}
                    onSelectIssue={setSelectedIssue}
                  />
                ) : (
                  <EmptyState
                    tone="success"
                    size="sm"
                    title="Nothing found on this scan"
                  />
                )}
              </>
            ))}
          {!detailLoading && !scanDetail && (
            <LoadFailure
              message="That scan's findings could not be loaded."
              onRetry={() => {
                if (selectedScanId !== null) loadScanDetail(selectedScanId);
              }}
            />
          )}
        </div>
      ) : loadingScans ? (
        <div className="space-y-2">
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
          <Skeleton className="h-14 w-full rounded-lg" />
        </div>
      ) : loadError ? (
        <LoadFailure message={loadError} onRetry={loadScans} />
      ) : !scans || scans.length === 0 ? (
        <EmptyState
          size="sm"
          title="No scans yet"
          description="A scan reads this repo's source and reports code-level issues: hardcoded secrets, injection bugs, unsafe deserialization."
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
              Scan this repo
            </Button>
          }
        />
      ) : (
        <div className="rounded-lg border border-border divide-y divide-border/60 overflow-hidden">
          {scans.map((scan) => (
            <button
              key={scan.id}
              type="button"
              onClick={() => loadScanDetail(scan.id)}
              className="flex items-center gap-3 w-full px-4 py-3 text-left hover:bg-muted/30 transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            >
              <ShieldAlert
                className="h-4 w-4 text-muted-foreground shrink-0"
                aria-hidden="true"
              />
              <div className="flex-1 min-w-0">
                <p className="text-sm font-medium text-foreground">
                  {scan.findingsCount} finding
                  {scan.findingsCount === 1 ? "" : "s"}
                </p>
                <p className="text-xs text-muted-foreground">
                  {formatDateTime(scan.scannedAt)}
                </p>
              </div>
              <span className="hidden sm:inline text-[11px] text-muted-foreground shrink-0 tabular-nums">
                {(scan.duration / 1000).toFixed(1)}s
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
