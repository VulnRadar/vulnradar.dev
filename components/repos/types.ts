// Shared types for the /repos page and its sub-components (the picker
// modal, the per-repo history panel). Split out so all three can import
// the same shapes without a circular import between page.tsx and its
// components.

import type { ScanResult } from "@/lib/scanner/types";

/** A translator for the repos namespace, as the pure helpers here take it. */
export type ReposT = (
  key: string,
  values?: Record<string, string | number>,
) => string;

export interface GithubRepo {
  fullName: string;
  private: boolean;
  defaultBranch: string;
  updatedAt: string;
  description: string | null;
}

/** One row of GET /api/internal/scan/github/history's grouped (no ?repo=) shape. */
export interface RepoScanSummary {
  repo: string;
  lastScan: {
    id: number;
    /** The id v4 calls the scan by. Null for a scan saved a moment ago on this page. */
    public_id: string | null;
    summary: ScanResult["summary"];
    findingsCount: number;
    duration: number;
    scannedAt: string;
  };
  scanCount: number;
}

/** What POST /api/v3/scan/github returns: a full ScanResult plus a few
 *  GitHub-specific extras -- see app/api/v3/scan/github/route.ts. */
export interface GithubScanOutcome {
  result: ScanResult;
  scanHistoryId: number | null;
  ref: string;
  filesScanned: number;
  /** Files that passed the filters but did not fit the scan's size caps. */
  filesSkippedByCaps: number;
  /** GitHub listed only part of the repo's tree, so some files were never
   *  seen. False from a server that predates the field. */
  treeTruncated: boolean;
  aiTokensUsed: number;
  aiReviewSkipped: boolean;
  /** The skip was the user's saved AI key failing to decrypt. False from a
   *  server that predates the field. */
  aiReviewKeyUnreadable: boolean;
  /** AI is switched off in the account's settings, so no file was sent to a
   *  model. False from a server that predates the field. */
  aiReviewDisabled: boolean;
  /** The account's AI review allowance ran out before every file, or before
   *  the first one. */
  aiReviewStoppedAtBudget: boolean;
  /** The server's per-run AI review limit stopped it before every file. */
  aiReviewStoppedAtRunCap: boolean;
  /** How much of the repo the AI review covered. Null from a server that
   *  predates the field. */
  aiReviewCoverage: AiReviewCoverage | null;
  /** Why the account could not cover even the first batch, when it could not. */
  aiReviewAllowanceMessage: string | null;
}

export interface AiReviewCoverage {
  filesReviewed: number;
  filesTotal: number;
  batchesReviewed: number;
  /** Batches sent whose call failed. Null from a server, or a stored scan,
   *  that predates the field. */
  batchesFailed: number | null;
  batchesTotal: number;
  /** Files each over the per-run limit on their own, skipped while the
   *  review carried on with the rest. */
  filesSkippedOverRunCap: string[];
}
