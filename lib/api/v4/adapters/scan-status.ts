import { readCrawlProgress } from "@/lib/scanner/crawl-progress";
import { FAILURE_KINDS, isFailureKind } from "@/lib/scanner/failure-kinds";

import type { V4ScanStatus } from "../public-types";
import type { V4Adapter } from "../types";

import { projectScan, scanIdOf } from "./scan";
import { isRecord, pick, type JsonObject } from "./shape";

/**
 * Failure kinds that mean the target could not be scanned, as opposed to the
 * scan being cancelled, refused by a quota or the engine breaking. Each is
 * an "unreachable" outcome: the page was never read.
 */
const TARGET_FAILURE_KINDS = new Set<string>(
  FAILURE_KINDS.filter((kind) => kind.startsWith("target_")),
);

const PROGRESS_KEYS = [
  "status",
  "currentCategory",
  "categoriesCompleted",
  "categoriesTotal",
  "elapsedMs",
  "partialFindings",
] as const;

/**
 * GET /scan/status/{id}. The finished `result` is a v4 Scan, the failure
 * sentence is `errorMessage` only (v3 also sends it as `error`, which v4
 * keeps for non-2xx answers), and an ended scan says how it ended in
 * `outcome`, so a client can tell a blocked or unreachable target from a
 * clean result without reading the incomplete areas itself.
 */
export const scanStatusAdapter: V4Adapter = (body) => {
  if (!isRecord(body)) return { body };
  const result = isRecord(body.result) ? body.result : null;
  const id =
    typeof body.publicId === "string"
      ? body.publicId
      : result
        ? scanIdOf(result)
        : undefined;

  const out: JsonObject = { id, ...pick(body, PROGRESS_KEYS) };

  // Added here and not by the route, whose body v3 sends as it is: v3 is
  // frozen.
  if (body.status === "running" && typeof id === "string") {
    const crawlProgress = readCrawlProgress(id);
    if (crawlProgress) out.crawlProgress = crawlProgress;
  }

  if (result) {
    const scan = projectScan(result, id);
    out.result = scan;
    if (scan.outcome) out.outcome = scan.outcome;
    if (scan.outcomeReason) out.outcomeReason = scan.outcomeReason;
  }

  if (body.status === "failed") {
    const message = body.errorMessage ?? body.error;
    if (typeof message === "string") out.errorMessage = message;
    if (isFailureKind(body.failureKind)) {
      out.failureKind = body.failureKind;
      if (TARGET_FAILURE_KINDS.has(body.failureKind)) {
        out.outcome = "unreachable";
        if (typeof message === "string") out.outcomeReason = message;
      }
    }
  }

  return { body: out as unknown as V4ScanStatus };
};

/**
 * DELETE /scan/status/{id}. A cancelled scan stays `failed` with
 * failureKind "cancelled"; v3's extra `cancelled: true` says the same thing
 * twice.
 */
export const scanCancelAdapter: V4Adapter = (body) =>
  isRecord(body)
    ? {
        body: {
          id: body.publicId,
          status: "failed",
          failureKind: "cancelled",
        },
      }
    : { body };
