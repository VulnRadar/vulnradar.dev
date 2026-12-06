import { NextResponse } from "next/server";
import { requirePermission } from "@/lib/auth/authorization";
import { withErrorHandling } from "@/lib/api/api-utils";
import { logError } from "@/lib/logging/log";
import { STAFF_PERMISSIONS } from "@/lib/auth/permissions-client";
import { getCheckDef } from "@/lib/scanner/registry";
import { getAsyncCheckDef } from "@/lib/scanner/async-check-catalog";
import { getSetting } from "@/lib/config/runtime-config";
import pool from "@/lib/database/db";
import { extractCheckId } from "@/lib/scanner/check-id";
import { RETIRED_CHECK_REDIRECTS } from "@/lib/seo/retired-checks";
import {
  aggregateCheckAccuracy,
  assessCheckAccuracy,
} from "@/lib/scanner/check-accuracy";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export interface CheckAccuracyEntry {
  checkId: string;
  title: string;
  category: string | null;
  severity: string | null;
  confirmed: number;
  falsePositive: number;
  notApplicable: number;
  total: number;
  /** 0-100, one decimal place. */
  falsePositiveRate: number;
  flagged: boolean;
  /** Never confirmed, and reported false often enough for its severity. */
  neverConfirmed: boolean;
  /** Severity-weighted Wilson lower bound. The default row order. */
  priority: number;
  /** Rows a person wrote, every verdict, not distinct accounts. */
  humanRows: number;
  /** Rows the AI verifier pre-filled. Shown, never counted in the rates. */
  aiRows: number;
  /** Hosts a person gave a verdict on. */
  distinctHosts: number;
  /** Of those, hosts where false positive outvotes confirmed. */
  fpHosts: number;
  /** The id is one a past release defined and this one does not. */
  retired: boolean;
}

interface EvidenceRow {
  finding_id: string;
  source: string;
  verdict: "confirmed" | "false_positive" | "not_applicable";
  host: string | null;
  n: number;
}

interface CheckEvidence {
  humanRows: number;
  aiRows: number;
  hosts: Map<string, { fp: number; confirmed: number }>;
}

/**
 * Row counts by author and per-host votes, which the account-based rates in
 * aggregateCheckAccuracy cannot show: a check wrong on four hosts is a
 * different problem from one wrong on a single site someone keeps rescanning.
 * Hosts are counted from human rows only, and a host votes false positive when
 * its false positives outnumber its confirmations (not_applicable abstains).
 * The host is cut out of finding_url in SQL, so the query returns one row per
 * (finding, author, verdict, host) rather than one per feedback row.
 */
async function aggregateEvidence(): Promise<Map<string, CheckEvidence>> {
  const retentionDays = await getSetting(
    "CLEANUP_SCAN_FINDING_FEEDBACK_RETENTION_DAYS",
  );
  const result = await pool.query<EvidenceRow>(
    `SELECT finding_id, source, verdict,
            lower(substring(finding_url from '^[a-zA-Z][a-zA-Z0-9+.-]*://(?:[^/?#@]*@)?([^/?#:]+)')) AS host,
            COUNT(*)::int AS n
     FROM scan_finding_feedback
     WHERE created_at >= NOW() - ($1 * INTERVAL '1 day')
     GROUP BY finding_id, source, verdict, host`,
    [retentionDays],
  );
  const out = new Map<string, CheckEvidence>();
  for (const row of result.rows) {
    const checkId = extractCheckId(row.finding_id);
    const entry = out.get(checkId) ?? {
      humanRows: 0,
      aiRows: 0,
      hosts: new Map(),
    };
    out.set(checkId, entry);
    if (row.source === "ai") {
      entry.aiRows += row.n;
      continue;
    }
    entry.humanRows += row.n;
    if (!row.host) continue;
    const votes = entry.hosts.get(row.host) ?? { fp: 0, confirmed: 0 };
    if (row.verdict === "false_positive") votes.fp += row.n;
    else if (row.verdict === "confirmed") votes.confirmed += row.n;
    entry.hosts.set(row.host, votes);
  }
  return out;
}

const NO_HUMAN_VERDICTS = {
  confirmed: 0,
  falsePositive: 0,
  notApplicable: 0,
  total: 0,
  users: 0,
  falsePositiveRate: 0,
};

/**
 * GET /api/v3/admin/engine-feedback/checks
 *
 * Powers the "Check Accuracy" table on the admin Engine Feedback panel.
 * The underlying aggregation (lib/scanner/check-accuracy.ts) is shared
 * with lib/scanner/adaptive-confidence.ts, which -- unlike this read-only
 * admin view -- DOES apply it automatically, discounting a finding's
 * confidence for a check flagged here as having a real false-positive
 * rate. This route stays a live read, not a cache: the admin panel wants
 * up-to-the-second numbers, not the confidence pass's TTL-cached snapshot.
 *
 * Check definitions come from two registries, not one. Most ids resolve
 * through getCheckDef (lib/scanner/checks-data/*.json), but the async
 * layer builds its findings in code with ids derived from the finding
 * title (`async-<slug>`), which are in no JSON file. Those used to fall
 * through to null and render as "Category: Unknown, Severity: Unknown"
 * for around 25 rows; getAsyncCheckDef resolves them against the catalog
 * those findings are actually built from.
 */
export const GET = withErrorHandling(async () => {
  const admin = await requirePermission(
    STAFF_PERMISSIONS.MANAGE_ENGINE_FEEDBACK,
  );
  if (!admin) {
    return NextResponse.json(
      { error: "Admin access required." },
      { status: 403 },
    );
  }

  const [thresholdPercent, minSampleSize] = await Promise.all([
    getSetting("ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT"),
    getSetting("ENGINE_FEEDBACK_MIN_SAMPLE_SIZE"),
  ]);

  try {
    const byCheck = await aggregateCheckAccuracy();

    const evidence = await aggregateEvidence();

    // A check only the AI verifier has weighed in on has no human verdicts, so
    // the account aggregate has no entry for it; it still gets a row so the
    // panel shows it as AI-only instead of not at all.
    const ids = new Set([...byCheck.keys(), ...evidence.keys()]);
    const checks: CheckAccuracyEntry[] = Array.from(ids).map((checkId) => {
      const counts = byCheck.get(checkId) ?? NO_HUMAN_VERDICTS;
      const ev = evidence.get(checkId);
      const hostVotes = [...(ev?.hosts.values() ?? [])];
      const def = getCheckDef(checkId) ?? getAsyncCheckDef(checkId);
      const severity = def?.severity ?? null;
      return {
        checkId,
        title: def?.title ?? checkId,
        category: def?.category ?? null,
        severity,
        confirmed: counts.confirmed,
        falsePositive: counts.falsePositive,
        notApplicable: counts.notApplicable,
        total: counts.total,
        falsePositiveRate: counts.falsePositiveRate,
        humanRows: ev?.humanRows ?? 0,
        aiRows: ev?.aiRows ?? 0,
        distinctHosts: hostVotes.length,
        fpHosts: hostVotes.filter((v) => v.fp > v.confirmed).length,
        retired: Object.hasOwn(RETIRED_CHECK_REDIRECTS, checkId),
        ...assessCheckAccuracy(counts, severity, {
          thresholdPercent,
          minSampleSize,
        }),
      };
    });

    // Priority first, not raw false-positive rate: sorting by rate put
    // every n=1 report at 100% above every check with real evidence
    // behind it. Rate is still a sortable column in the table.
    checks.sort(
      (a, b) =>
        b.priority - a.priority ||
        b.falsePositiveRate - a.falsePositiveRate ||
        b.total - a.total,
    );

    return NextResponse.json({ checks, thresholdPercent, minSampleSize });
  } catch (error) {
    logError("admin", "failed to aggregate check feedback", error, {
      adminId: admin.id,
    });
    return NextResponse.json(
      { error: "Failed to load check feedback." },
      { status: 500 },
    );
  }
});
