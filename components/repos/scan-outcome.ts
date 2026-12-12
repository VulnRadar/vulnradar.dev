import type { ScanResult } from "@/lib/scanner/types";
import { APP_NAME } from "@/lib/config/client-constants";
import type { AiReviewCoverage, GithubScanOutcome, ReposT } from "./types";

/**
 * POST /api/v3/scan/github's body as the /repos page keeps it: the ScanResult
 * on its own and the GitHub extras beside it, every extra defaulted so a
 * response from an older server still renders.
 */
export function parseGithubScanResponse(
  data: Record<string, unknown>,
): GithubScanOutcome {
  const {
    scanHistoryId,
    ref,
    filesScanned,
    filesSkippedByCaps,
    treeTruncated,
    aiTokensUsed,
    aiReviewSkipped,
    aiReviewKeyUnreadable,
    aiReviewDisabled,
    aiReviewStoppedAtBudget,
    aiReviewStoppedAtRunCap,
    aiReviewCoverage,
    aiReviewAllowanceMessage,
    ...result
  } = data;
  return {
    result: result as unknown as ScanResult,
    scanHistoryId: typeof scanHistoryId === "number" ? scanHistoryId : null,
    ref: typeof ref === "string" ? ref : "",
    filesScanned: Number(filesScanned) || 0,
    // A number only: 3.9.x sent a boolean here, which Number() reads as 1.
    filesSkippedByCaps:
      typeof filesSkippedByCaps === "number" && filesSkippedByCaps > 0
        ? filesSkippedByCaps
        : 0,
    treeTruncated: treeTruncated === true,
    aiTokensUsed: Number(aiTokensUsed) || 0,
    aiReviewSkipped: aiReviewSkipped === true,
    aiReviewKeyUnreadable: aiReviewKeyUnreadable === true,
    aiReviewDisabled: aiReviewDisabled === true,
    aiReviewStoppedAtBudget: aiReviewStoppedAtBudget === true,
    aiReviewStoppedAtRunCap: aiReviewStoppedAtRunCap === true,
    aiReviewCoverage: parseCoverage(aiReviewCoverage),
    aiReviewAllowanceMessage:
      typeof aiReviewAllowanceMessage === "string" && aiReviewAllowanceMessage
        ? aiReviewAllowanceMessage
        : null,
  };
}

function parseCoverage(raw: unknown): AiReviewCoverage | null {
  if (typeof raw !== "object" || raw === null) return null;
  const c = raw as Record<string, unknown>;
  const n = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null;
  const filesReviewed = n(c.filesReviewed);
  const filesTotal = n(c.filesTotal);
  if (filesReviewed === null || filesTotal === null) return null;
  return {
    filesReviewed,
    filesTotal,
    batchesReviewed: n(c.batchesReviewed) ?? 0,
    batchesFailed: n(c.batchesFailed),
    batchesTotal: n(c.batchesTotal) ?? 0,
    filesSkippedOverRunCap: Array.isArray(c.filesSkippedOverRunCap)
      ? c.filesSkippedOverRunCap.filter(
          (p): p is string => typeof p === "string",
        )
      : [],
  };
}

/**
 * The notice for a repo scan reopened from history. GET /api/v3/history/[id]
 * spreads scan_history.result_meta over the row, and the scan route stores
 * the same coverage keys there that its response carries, so the one parser
 * reads both and a reopened scan says what the live result said. A scan
 * stored before coverage was kept carries none of the keys and gets no
 * notice, which is what it got before.
 */
export function historyAiReviewNotice(
  data: Record<string, unknown>,
  t: ReposT,
  locale = "en",
): AiReviewNotice | null {
  return aiReviewNotice(parseGithubScanResponse(data), t, locale);
}

export interface AiReviewNotice {
  /** skipped: no AI endpoint. not_run: a limit stopped it before the first
   *  batch. failed: no batch was answered and at least one call failed.
   *  partial: some files covered. */
  kind: "skipped" | "not_run" | "failed" | "partial";
  title: string;
  paragraphs: string[];
  /** Files the AI review covered, or null when the server did not say. */
  filesReviewed: number | null;
}

/** How many skipped paths the notice names before it counts the rest. */
const NAMED_SKIPPED_FILES = 3;

function skippedOverCapClause(
  paths: string[],
  t: ReposT,
  locale: string,
): string {
  if (paths.length === 1) return t("aiCauseSkippedOne", { path: paths[0] });
  const named = paths.slice(0, NAMED_SKIPPED_FILES);
  const rest = paths.length - named.length;
  const list =
    rest > 0
      ? t("aiListMore", { names: named.join(", "), rest })
      : new Intl.ListFormat(locale, {
          style: "long",
          type: "conjunction",
        }).format(named);
  return t("aiCauseSkippedMany", { count: paths.length, list });
}

/**
 * What the result has to say about the AI review whenever it did not cover
 * the whole repo: it did not run, it skipped files over the server's per-run
 * limit, it stopped at the account's allowance or that limit, or the provider
 * failed on part of it. Null when it covered every file. A repo review that
 * is partly AI-reviewed must never read as a complete one, and the pattern
 * scan, which always covers every file, is said to have done so.
 *
 * Each cause is said in the order the run met it, so a first batch whose call
 * failed before a limit stopped the run reads as a failure and then a stop.
 * It used to read as "the first batch is over the limit", about a batch that
 * had been sent.
 */
export function aiReviewNotice(
  outcome: GithubScanOutcome,
  t: ReposT,
  locale = "en",
): AiReviewNotice | null {
  const coverage = outcome.aiReviewCoverage;
  const total = coverage?.filesTotal ?? outcome.filesScanned;
  const reviewed = coverage?.filesReviewed ?? null;
  const skippedFiles = coverage?.filesSkippedOverRunCap ?? [];
  const incomplete = reviewed !== null && reviewed < total;
  if (
    !outcome.aiReviewSkipped &&
    !outcome.aiReviewDisabled &&
    !outcome.aiReviewStoppedAtBudget &&
    !outcome.aiReviewStoppedAtRunCap &&
    !incomplete &&
    skippedFiles.length === 0
  ) {
    return null;
  }

  const patternLine = t("aiPattern", { count: outcome.filesScanned });

  if (outcome.aiReviewDisabled) {
    return {
      kind: "skipped",
      title: t("aiTitleNotRun"),
      paragraphs: [t("aiOff"), patternLine],
      filesReviewed: 0,
    };
  }

  if (outcome.aiReviewSkipped) {
    return {
      kind: "skipped",
      title: t("aiTitleNotRun"),
      paragraphs: [
        outcome.aiReviewKeyUnreadable
          ? t("aiKeyUnreadable", { app: APP_NAME })
          : t("aiNoProvider"),
        patternLine,
      ],
      filesReviewed: 0,
    };
  }

  // Null from a server, or a stored scan, that predates the count. Then a
  // shortfall with no stop and nothing skipped can only have been failures,
  // which is how it was told before the count existed.
  const failedBatches = coverage?.batchesFailed ?? null;
  const anySent =
    coverage && failedBatches !== null
      ? coverage.batchesReviewed + failedBatches > 0
      : reviewed !== 0;
  const stop = outcome.aiReviewStoppedAtRunCap
    ? "run_cap"
    : outcome.aiReviewStoppedAtBudget
      ? "budget"
      : null;
  const inferredFailure =
    failedBatches === null && stop === null && skippedFiles.length === 0;
  const failed =
    (failedBatches !== null && failedBatches > 0) || inferredFailure;

  // One whole sentence per cause, in the order the run met them: a word order
  // that joins fragments with a comma does not survive translation.
  const causes: string[] = [];
  if (skippedFiles.length > 0) {
    causes.push(skippedOverCapClause(skippedFiles, t, locale));
  }
  if (failed) {
    causes.push(
      reviewed === 0 && stop === null
        ? t("aiCauseFailedEvery")
        : failedBatches === null
          ? t("aiCauseFailedPart")
          : t("aiCauseFailedBatches", { count: failedBatches }),
    );
  }
  if (stop === "run_cap") {
    causes.push(
      anySent
        ? t("aiCauseCapSent")
        : skippedFiles.length > 0
          ? t("aiCauseCapSkipped")
          : t("aiCauseCapFirst"),
    );
  } else if (stop === "budget") {
    causes.push(anySent ? t("aiCauseBudgetSent") : t("aiCauseBudgetFirst"));
  }
  if (causes.length === 0) causes.push(t("aiCauseGeneric"));

  const missed = reviewed === null ? null : total - reviewed;
  const consequence =
    missed === null
      ? t("aiConsequenceUnknown")
      : reviewed === 0
        ? t("aiConsequenceNone")
        : t("aiConsequenceSome", { count: missed });
  const cause = [...causes, consequence].join(" ");

  if (reviewed === 0) {
    return {
      kind: failed ? "failed" : "not_run",
      title: failed ? t("aiTitleFailed") : t("aiTitleNotRun"),
      paragraphs: [
        cause,
        patternLine,
        ...(stop === "budget" && !anySent && outcome.aiReviewAllowanceMessage
          ? [outcome.aiReviewAllowanceMessage]
          : []),
      ],
      filesReviewed: 0,
    };
  }

  return {
    kind: "partial",
    title:
      reviewed === null
        ? t("aiTitleStopped")
        : t("aiTitleCovered", { reviewed, total }),
    paragraphs: [`${cause} ${t("aiPartialTail")}`, patternLine],
    filesReviewed: reviewed,
  };
}

/** The "AI review" stat: tokens for a whole review, coverage otherwise. */
export function aiReviewStatValue(
  outcome: GithubScanOutcome,
  notice: AiReviewNotice | null,
  t: ReposT,
): string {
  if (!notice) return t("aiStatTokens", { count: outcome.aiTokensUsed });
  if (notice.kind === "skipped") return t("aiStatSkipped");
  if (notice.kind === "not_run") return t("aiStatNotRun");
  if (notice.kind === "failed") return t("aiStatFailed");
  if (notice.filesReviewed === null) return t("aiStatPartial");
  const total = outcome.aiReviewCoverage?.filesTotal ?? outcome.filesScanned;
  return t("aiStatCovered", { reviewed: notice.filesReviewed, total });
}
