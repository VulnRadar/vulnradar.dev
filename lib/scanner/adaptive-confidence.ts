/**
 * The finalise pass that writes every finding's confidence and its reasons
 * (lib/scanner/confidence.ts): the evidence the check stands on
 * (lib/scanner/evidence-class.ts), then what people's verdicts on that check
 * say (scan_finding_feedback, aggregated in lib/scanner/check-accuracy.ts).
 *
 * The history factor is deliberately conservative: a check is only discounted
 * once it crosses the EXACT same "flagged" rule the admin panel already uses
 * (isFlaggedNoisy: ENGINE_FEEDBACK_MIN_SAMPLE_SIZE +
 * ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT, counted in hosts from people's
 * verdicts only, never the AI verifier's, with three accounts behind it). The
 * discount is proportional, `confidence * (1 - falsePositiveRate / 100)`, and
 * never goes below CONFIDENCE_FLOOR. ADAPTIVE_CONFIDENCE_ENABLED switches the
 * history factor off; the evidence factor is written either way.
 *
 * The per-check accuracy map is cached in-memory with a TTL: feedback
 * accumulates slowly (human submissions), so recomputing the full
 * scan_finding_feedback aggregation on every single scan would be one
 * more full table scan per scan for no real benefit. Fail-open by
 * construction, matching every other post-processing pass in this
 * codebase (cve-enrichment.ts, cvss.ts): a failure in the history lookup
 * leaves the evidence-only score rather than failing the scan.
 */

import { getSetting } from "@/lib/config/runtime-config";
import {
  aggregateCheckAccuracy,
  extractCheckId,
  isFlaggedNoisy,
} from "./check-accuracy";
import type { CheckAccuracyCounts } from "./check-accuracy";
import { applyCheckOverrides } from "./check-overrides";
import { combineConfidence, methodForLegacyType } from "./confidence";
import type { HistoryInput } from "./confidence";
import { resolveEvidence } from "./evidence-class";
import { getCheckDef } from "./registry";
import { pageChecks } from "./checks/page-checks";
import { packChecks, type PackCheckEntry } from "./packs";
import type { PageCheck } from "./check-types";
import type { Vulnerability } from "./types";
import { APP_NAME } from "@/lib/config/constants";

export { CONFIDENCE_FLOOR } from "./confidence";

const CACHE_TTL_MS = 60 * 60 * 1000; // 1h

let cache: {
  map: Map<string, CheckAccuracyCounts>;
  fetchedAt: number;
} | null = null;

function isCacheFresh(): boolean {
  return cache !== null && Date.now() - cache.fetchedAt < CACHE_TTL_MS;
}

async function getCachedCheckAccuracy(): Promise<
  Map<string, CheckAccuracyCounts>
> {
  if (isCacheFresh()) return cache!.map;
  try {
    const map = await aggregateCheckAccuracy();
    cache = { map, fetchedAt: Date.now() };
    return map;
  } catch (err) {
    console.error(
      `[${APP_NAME}] adaptive-confidence: failed to refresh check-accuracy cache (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
    return cache?.map ?? new Map();
  }
}

/** Test-only: clears the module-level cache so each test starts cold. */
export function _resetCheckAccuracyCacheForTests(): void {
  cache = null;
}

const pageCheckById = new Map<string, PageCheck>(
  pageChecks.map((c) => [c.id, c]),
);
// Pack checks of the other kinds declare their evidence class the same way.
const packCheckById = new Map<string, PackCheckEntry>(
  packChecks.map((entry) => [entry.check.id, entry]),
);

/** The evidence one finding stands on, from its check's method and calibration. */
export function evidenceOf(finding: Vulnerability): {
  confidence: number;
  reason: string;
} {
  const checkId = extractCheckId(finding.id);
  const pageCheck = pageCheckById.get(checkId);
  const pack = pageCheck ? undefined : packCheckById.get(checkId);
  const def = pageCheck || pack ? undefined : getCheckDef(checkId);
  const method = pageCheck
    ? pageCheck.method
    : pack
      ? pack.method
      : def
        ? methodForLegacyType(def.type)
        : undefined;
  // A finding scored before keeps its evidence number, not its shown one.
  const stored = finding.confidenceFactors?.find(
    (f) => f.source === "evidence",
  );
  const said = stored?.effect ?? finding.confidence;
  // An id no table knows (an instance- version check) keeps the reason it was written with.
  const declared =
    pageCheck ??
    pack?.check ??
    (def || !stored ? undefined : { evidenceNote: stored.reason });
  return resolveEvidence(checkId, method, said, finding, declared);
}

/**
 * A finding stored before findings carried their reasons, with the evidence
 * number a legacy registry check would be given today. The registry used to
 * keep its own per-type table (body-pattern 70, url-check 82, combined 85) and
 * now reads METHOD_CONFIDENCE, so grading an old scan on its stored numbers
 * next to a new scan of the same page would grade the engine's change, not the
 * site's. Findings that already carry an evidence factor, and checks that are
 * not legacy registry checks, are returned as they are.
 */
export function withCurrentEvidence(finding: Vulnerability): Vulnerability {
  if (finding.confidenceFactors?.some((f) => f.source === "evidence")) {
    return finding;
  }
  const checkId = extractCheckId(finding.id);
  if (pageCheckById.has(checkId) || packCheckById.has(checkId)) return finding;
  const def = getCheckDef(checkId);
  if (!def) return finding;
  const { confidence } = resolveEvidence(
    def.id,
    methodForLegacyType(def.type),
    undefined,
    { evidence: finding.evidence },
  );
  return { ...finding, confidence };
}

/**
 * Writes `confidence` and `confidenceFactors` on every finding. The admin's
 * explicit per-check overrides (check-overrides.ts: hide a check or show it as
 * info until a date) are applied first, in the same pass, and whether or not
 * adaptive confidence is switched on.
 */
export async function applyAdaptiveConfidence(
  input: Vulnerability[],
): Promise<Vulnerability[]> {
  if (input.length === 0) return input;
  const findings = await applyCheckOverrides(input);

  let historyOf: (finding: Vulnerability) => HistoryInput | null = () => null;
  try {
    if (await getSetting("ADAPTIVE_CONFIDENCE_ENABLED")) {
      const [minSampleSize, thresholdPercent, accuracyMap] = await Promise.all([
        getSetting("ENGINE_FEEDBACK_MIN_SAMPLE_SIZE"),
        getSetting("ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT"),
        getCachedCheckAccuracy(),
      ]);
      historyOf = (finding) => {
        const counts = accuracyMap.get(extractCheckId(finding.id));
        return counts
          ? {
              counts,
              flagged: isFlaggedNoisy(counts, {
                minSampleSize,
                thresholdPercent,
              }),
            }
          : null;
      };
    }
  } catch (err) {
    console.error(
      `[${APP_NAME}] adaptive-confidence: history lookup failed, scoring on evidence only (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }

  return findings.map((finding) => ({
    ...finding,
    ...combineConfidence(finding, {
      evidence: evidenceOf(finding),
      history: historyOf(finding),
    }),
  }));
}
