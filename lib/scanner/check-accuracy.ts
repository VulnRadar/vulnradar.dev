/**
 * Aggregates scan_finding_feedback (collected app-wide via POST
 * /api/v3/scan/feedback) into a per-check false-positive rate: across
 * every host anyone gave a verdict on, what fraction of the hosts this check
 * fired on were marked false_positive rather than confirmed. A person's
 * verdict counts in full, the AI verifier's at a quarter, and a person's
 * verdict on a host overrides the AI's.
 *
 * Shared by two consumers with different freshness needs: the admin
 * Engine Feedback panel (app/api/v3/admin/engine-feedback/checks/route.ts)
 * reads it live, on demand; lib/scanner/adaptive-confidence.ts caches it
 * with a TTL and uses it to discount a finding's confidence for a check
 * with a real, statistically meaningful false-positive rate. Both need the
 * exact same extraction/aggregation logic, so it lives here once rather
 * than risking the two definitions drifting apart.
 */

import pool from "@/lib/database/db";
import { getSetting } from "@/lib/config/runtime-config";
import { extractCheckId } from "./check-id";
import { RETIRED_CHECK_REDIRECTS } from "@/lib/seo/retired-checks";
import { escapeLikePattern } from "@/lib/utils/escape";

// Re-exported so the existing importers keep working; the rule itself lives in
// a module with no database import.
export { extractCheckId };

/**
 * Evidence about one check, counted in HOSTS: a host is one site that someone
 * gave a verdict on, www stripped, however many pages, accounts or rescans
 * produced rows for it. `confirmed`, `falsePositive` and `notApplicable` are
 * numbers of hosts, each host counted once under its single verdict.
 *
 * Where a host has a verdict from a person, that is the host's verdict and the
 * AI verifier's rows for it are ignored (a human overrides the AI). A host
 * with only AI rows still counts, at AI_HOST_WEIGHT.
 */
export interface CheckAccuracyCounts {
  /** Hosts whose verdict is "confirmed". */
  confirmed: number;
  /** Hosts whose verdict is "false positive". Same number as `fpHosts`. */
  falsePositive: number;
  /** Hosts whose verdict is "not applicable". Not part of `total`. */
  notApplicable: number;
  /**
   * The denominator of the rate: confirmed + falsePositive hosts. A check
   * that does not apply to a site says nothing about whether it fires wrongly
   * where it does apply, so not_applicable stays out of it.
   */
  total: number;
  /** Distinct accounts with any verdict on this check, a person's or the AI's. */
  users: number;
  /** Distinct accounts that gave a verdict themselves. */
  humanUsers: number;
  /** Rows a person wrote, whatever their verdict. */
  humanRows: number;
  /** Rows the AI verifier wrote, whatever their verdict. */
  aiRows: number;
  /** Hosts with any verdict at all, not_applicable included. */
  distinctHosts: number;
  /** Hosts whose verdict is "false positive". */
  fpHosts: number;
  /** False-positive hosts that a person, not the AI, called so. */
  humanFpHosts: number;
  /**
   * `total` with each host weighed: 1 when a person gave the verdict, AI_HOST_WEIGHT
   * when only the AI did. What the sample-size rule and the rate are measured on.
   */
  weight: number;
  /** The same weighing, over the false-positive hosts only. */
  fpWeight: number;
  /** 0-100, one decimal place, fpWeight over weight. */
  falsePositiveRate: number;
  /** The id is one this release no longer emits (lib/seo/retired-checks.ts). */
  retired: boolean;
}

/**
 * How much one host that only the AI verifier has an opinion on counts next to
 * a host a person gave a verdict on. The verifier is right often enough to be
 * worth including and wrong often enough (it files a scanner's own bad fetch
 * as a false positive) that it must never be what flags a check.
 */
export const AI_HOST_WEIGHT = 0.25;

type Verdict = "confirmed" | "false_positive" | "not_applicable";

interface FeedbackVerdictRow {
  finding_id: string;
  finding_url: string | null;
  verdict: Verdict;
  source: "human" | "ai";
  user_ids: number[];
  row_count: number;
}

/** www-stripped lower-case host, or the trimmed text when it is not a URL. */
export function hostOfFindingUrl(url: string | null): string {
  const text = (url ?? "").trim();
  try {
    return new URL(text).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return text.toLowerCase();
  }
}

interface SourceVerdicts {
  confirmed: Set<number>;
  falsePositive: Set<number>;
  notApplicable: Set<number>;
}

interface HostEvidence {
  human: SourceVerdicts;
  ai: SourceVerdicts;
}

const emptyVerdicts = (): SourceVerdicts => ({
  confirmed: new Set(),
  falsePositive: new Set(),
  notApplicable: new Set(),
});

/**
 * One host's single verdict from the accounts that gave one. More accounts
 * saying false positive than confirmed makes it a false positive; a tie goes
 * to confirmed, because a check is only called noisy on a clear majority.
 * not_applicable is the answer only when nobody said confirmed or false.
 */
function hostVerdict(v: SourceVerdicts): Verdict | null {
  if (v.falsePositive.size > v.confirmed.size) return "false_positive";
  if (v.confirmed.size > 0) return "confirmed";
  if (v.notApplicable.size > 0) return "not_applicable";
  return null;
}

const hasVerdict = (v: SourceVerdicts): boolean =>
  v.confirmed.size + v.falsePositive.size + v.notApplicable.size > 0;

function isRetiredCheck(checkId: string): boolean {
  return Object.hasOwn(RETIRED_CHECK_REDIRECTS, checkId);
}

/**
 * A live GROUP BY, not a materialized table: feedback row counts are
 * nowhere near the volume that would justify precomputation on write.
 * Callers that run this often (every scan, potentially) should cache the
 * result themselves rather than calling this per-finding or per-scan --
 * see adaptive-confidence.ts's own TTL cache.
 *
 * Bounded to the feedback retention window. The retention pass deletes
 * confirmed and not_applicable rows at that age and keeps a user's
 * false_positive rows for good, so without the bound every check's false
 * positive rate would only ever drift upward, and that rate feeds the adaptive
 * confidence discount.
 *
 * Counted by host, from both sources. It used to be one count per row, then
 * per account, and in the production export one host (a Moodle site, rescanned
 * thirteen times) was 53 of the 57 rows behind a check's rate. The AI's rows
 * are kept and weighed (AI_HOST_WEIGHT) rather than dropped, but a host a
 * person has a verdict on takes that verdict alone. The ids are aggregated per
 * finding and URL here and unioned per check in JS, so the "which check is
 * this id" rule stays the one extractCheckId.
 */
export async function aggregateCheckAccuracy(): Promise<
  Map<string, CheckAccuracyCounts>
> {
  const retentionDays = await getSetting(
    "CLEANUP_SCAN_FINDING_FEEDBACK_RETENTION_DAYS",
  );
  const result = await pool.query<FeedbackVerdictRow>(
    `SELECT finding_id, finding_url, verdict, source,
            array_agg(DISTINCT user_id) AS user_ids, COUNT(*)::int AS row_count
     FROM scan_finding_feedback
     WHERE created_at >= NOW() - ($1 * INTERVAL '1 day')
       AND user_id IS NOT NULL
     GROUP BY finding_id, finding_url, verdict, source`,
    [retentionDays],
  );

  const byCheck = new Map<
    string,
    {
      hosts: Map<string, HostEvidence>;
      humanRows: number;
      aiRows: number;
      users: Set<number>;
      humanUsers: Set<number>;
    }
  >();
  for (const row of result.rows) {
    const checkId = extractCheckId(row.finding_id);
    const entry = byCheck.get(checkId) ?? {
      hosts: new Map(),
      humanRows: 0,
      aiRows: 0,
      users: new Set<number>(),
      humanUsers: new Set<number>(),
    };
    byCheck.set(checkId, entry);

    const human = row.source === "human";
    if (human) entry.humanRows += row.row_count;
    else entry.aiRows += row.row_count;

    const host = hostOfFindingUrl(row.finding_url);
    const evidence = entry.hosts.get(host) ?? {
      human: emptyVerdicts(),
      ai: emptyVerdicts(),
    };
    entry.hosts.set(host, evidence);
    const bucket = human ? evidence.human : evidence.ai;
    const accounts =
      row.verdict === "confirmed"
        ? bucket.confirmed
        : row.verdict === "false_positive"
          ? bucket.falsePositive
          : row.verdict === "not_applicable"
            ? bucket.notApplicable
            : null;
    for (const id of row.user_ids ?? []) {
      accounts?.add(id);
      if (accounts) {
        entry.users.add(id);
        if (human) entry.humanUsers.add(id);
      }
    }
  }

  const out = new Map<string, CheckAccuracyCounts>();
  for (const [checkId, entry] of byCheck) {
    let confirmed = 0;
    let fpHosts = 0;
    let humanFpHosts = 0;
    let notApplicable = 0;
    let weight = 0;
    let fpWeight = 0;
    for (const evidence of entry.hosts.values()) {
      const byPerson = hasVerdict(evidence.human);
      const verdict = hostVerdict(byPerson ? evidence.human : evidence.ai);
      if (verdict === null) continue;
      const hostWeight = byPerson ? 1 : AI_HOST_WEIGHT;
      if (verdict === "not_applicable") {
        notApplicable++;
        continue;
      }
      weight += hostWeight;
      if (verdict === "confirmed") {
        confirmed++;
      } else {
        fpHosts++;
        fpWeight += hostWeight;
        if (byPerson) humanFpHosts++;
      }
    }
    const distinctHosts = confirmed + fpHosts + notApplicable;
    if (distinctHosts === 0) continue;
    out.set(checkId, {
      confirmed,
      falsePositive: fpHosts,
      notApplicable,
      total: confirmed + fpHosts,
      users: entry.users.size,
      humanUsers: entry.humanUsers.size,
      humanRows: entry.humanRows,
      aiRows: entry.aiRows,
      distinctHosts,
      fpHosts,
      humanFpHosts,
      weight,
      fpWeight,
      falsePositiveRate:
        weight > 0 ? Math.round((fpWeight / weight) * 1000) / 10 : 0,
      retired: isRetiredCheck(checkId),
    });
  }
  return out;
}

/**
 * The fewest distinct accounts whose verdicts can mark a check noisy, whatever
 * the sample-size setting says. The setting counts hosts and an admin can
 * lower it; this is the floor under it that a handful of free accounts cannot
 * get beneath, because a noisy check is discounted on everybody's scans. Only
 * accounts that gave a verdict themselves count toward it.
 */
export const MIN_DISTINCT_USERS = 3;

/**
 * The one "this check is noisy" rule: the admin panel's flag and the adaptive
 * confidence discount both read it, so a check is discounted exactly when the
 * panel shows it flagged. The AI verifier's rows add to the weighed sample and
 * the rate but can never satisfy the rule alone: it needs three accounts and at
 * least one false-positive host that a person reported. A retired check is
 * never flagged, since nothing emits it any more.
 */
export function isFlaggedNoisy(
  counts: CheckAccuracyCounts,
  rule: CheckAccuracyVerdictRule,
): boolean {
  return (
    !counts.retired &&
    counts.humanFpHosts >= 1 &&
    counts.humanUsers >= MIN_DISTINCT_USERS &&
    counts.weight >= rule.minSampleSize &&
    counts.falsePositiveRate >= rule.thresholdPercent
  );
}

/**
 * Lower bound of the Wilson score interval for a proportion, at ~95%
 * confidence (z = 1.96).
 *
 * The raw false-positive rate is a terrible ranking key at small n: one
 * report of "false positive" and nothing else is 100%, which outranks a
 * check with six false positives out of ten. Wilson answers the question
 * the operator is actually asking -- "how bad is this check at worst,
 * given how little we know?" -- so 1/1 scores 0.21 while 6/10 scores 0.31
 * and the better-evidenced check sorts first. The rate itself is still
 * shown; this only decides order.
 */
export function wilsonLowerBound(successes: number, total: number): number {
  if (total <= 0) return 0;
  const z = 1.96;
  const z2 = z * z;
  const p = successes / total;
  const denominator = 1 + z2 / total;
  const centre = p + z2 / (2 * total);
  const margin =
    z * Math.sqrt((p * (1 - p)) / total + z2 / (4 * total * total));
  return Math.max(0, (centre - margin) / denominator);
}

/**
 * How many false-positive reports a check that has NEVER been confirmed
 * needs before the panel calls it out.
 *
 * The flat "20% of at least 5 samples" rule cannot see these at all: a
 * Critical check with one report, that report being "false positive", is
 * n=1 and so invisible, while a Low check sitting at exactly 20% over 5
 * samples gets flagged. That is backwards. A finding nobody has ever
 * agreed with is a different and worse failure than a finding people
 * sometimes disagree with, and the more severe the finding the louder it
 * is when it misfires: a bogus Critical is what makes someone distrust
 * the whole scanner. So the bar drops to a single report for Critical and
 * High, and stays at two everywhere else (including unknown severity) so
 * a lone shrug on a Low check does not fill the page with n=1 noise.
 */
const NEVER_CONFIRMED_MIN_FALSE_POSITIVES: Record<string, number> = {
  critical: 1,
  high: 1,
  medium: 2,
  low: 2,
  info: 2,
};
const NEVER_CONFIRMED_DEFAULT_MIN = 2;

export function neverConfirmedFloor(severity: string | null): number {
  if (!severity) return NEVER_CONFIRMED_DEFAULT_MIN;
  return (
    NEVER_CONFIRMED_MIN_FALSE_POSITIVES[severity.toLowerCase()] ??
    NEVER_CONFIRMED_DEFAULT_MIN
  );
}

/**
 * Ranking weight per severity. Two checks with the same evidence are not
 * equally urgent to retune: a wrong Critical is what makes someone stop
 * trusting the scanner, a wrong Info is background noise. Within one
 * severity the Wilson bound decides everything, so ten reports at 60%
 * still outrank one at 100%; across severities the spread here (1.6 down
 * to 0.85) is wide enough that a never-confirmed Critical can outrank a
 * well-evidenced Info, which is the intended answer to "what should I
 * look at first".
 */
const SEVERITY_PRIORITY_WEIGHT: Record<string, number> = {
  critical: 1.6,
  high: 1.35,
  medium: 1.15,
  low: 1,
  info: 0.85,
};

export interface CheckAccuracyVerdictRule {
  /** 0-100. The existing ENGINE_FEEDBACK_NOISE_THRESHOLD_PERCENT setting. */
  thresholdPercent: number;
  /** The existing ENGINE_FEEDBACK_MIN_SAMPLE_SIZE setting. */
  minSampleSize: number;
}

export interface CheckAccuracyAssessment {
  /**
   * isFlaggedNoisy: at or above the configured false-positive percentage,
   * with at least the configured sample size, from at least
   * MIN_DISTINCT_USERS accounts. The two settings mean what they always
   * did, now counted in hosts rather than rows.
   */
  flagged: boolean;
  /**
   * Never once confirmed, and reported false on at least
   * neverConfirmedFloor(severity) hosts (weighed), at least one of them by a
   * person. Independent of `flagged`: it is what that rule structurally
   * cannot see.
   */
  neverConfirmed: boolean;
  /** Sort key. Higher is more worth an operator's time. */
  priority: number;
}

export function assessCheckAccuracy(
  counts: CheckAccuracyCounts,
  severity: string | null,
  rule: CheckAccuracyVerdictRule,
): CheckAccuracyAssessment {
  const weight = severity
    ? (SEVERITY_PRIORITY_WEIGHT[severity.toLowerCase()] ?? 1)
    : 1;
  return {
    flagged: isFlaggedNoisy(counts, rule),
    neverConfirmed:
      !counts.retired &&
      counts.confirmed === 0 &&
      counts.humanFpHosts >= 1 &&
      counts.fpWeight >= neverConfirmedFloor(severity),
    priority:
      Math.round(
        wilsonLowerBound(counts.fpWeight, counts.weight) * weight * 10000,
      ) / 10000,
  };
}

/** One submitted verdict, as the admin panel's expandable row shows it. */
export interface CheckFeedbackVerdict {
  id: number;
  checkId: string;
  /** The page the finding was on. Rendered as text, never as a link. */
  findingUrl: string;
  verdict: "confirmed" | "false_positive" | "not_applicable";
  /** Free text the submitter typed. Truncated; may be empty. */
  notes: string;
  createdAt: string;
}

interface FeedbackDetailRow {
  id: number;
  finding_id: string;
  finding_url: string;
  verdict: CheckFeedbackVerdict["verdict"];
  notes: string | null;
  created_at: Date | string;
}

/** Long enough to be evidence, short enough not to wreck the table. */
const MAX_URL_CHARS = 300;
const MAX_NOTE_CHARS = 500;

function clamp(value: string, max: number): string {
  return value.length > max ? `${value.slice(0, max)}...` : value;
}

/**
 * The individual verdicts behind one or more check-accuracy rows.
 *
 * Counts alone say "credit-card-pattern is 100% false positive" but not
 * what it fired on or why the submitter disagreed, which is the only part
 * that tells someone how to fix the detector. Loaded on demand rather
 * than with the table, and capped per check, so one noisy check cannot
 * blow up the response.
 *
 * `finding_id` is `<checkId>--<hash>`, so the SQL narrows with a prefix
 * LIKE and the exact grouping is re-done in JS with extractCheckId --
 * a check id that itself contained "--" would otherwise pull in a
 * neighbouring check's rows.
 */
export async function fetchCheckFeedbackVerdicts(
  checkIds: string[],
  perCheck: number,
): Promise<Map<string, CheckFeedbackVerdict[]>> {
  const out = new Map<string, CheckFeedbackVerdict[]>();
  if (checkIds.length === 0 || perCheck <= 0) return out;
  for (const id of checkIds) out.set(id, []);

  // LIKE metacharacters in a check id would otherwise widen the match.
  const patterns = checkIds.map((id) => `${escapeLikePattern(id)}--%`);
  // A hard ceiling on top of the per-check cap: this is a live admin read,
  // not a report job.
  const globalCap = Math.min(checkIds.length * perCheck * 2, 2000);

  const result = await pool.query<FeedbackDetailRow>(
    `SELECT id, finding_id, finding_url, verdict, notes, created_at
     FROM scan_finding_feedback
     WHERE finding_id = ANY($1::text[])
        OR finding_id LIKE ANY($2::text[])
     ORDER BY created_at DESC, id DESC
     LIMIT $3`,
    [checkIds, patterns, globalCap],
  );

  for (const row of result.rows) {
    const checkId = extractCheckId(row.finding_id);
    const bucket = out.get(checkId);
    if (!bucket || bucket.length >= perCheck) continue;
    bucket.push({
      id: row.id,
      checkId,
      findingUrl: clamp(row.finding_url ?? "", MAX_URL_CHARS),
      verdict: row.verdict,
      notes: clamp((row.notes ?? "").trim(), MAX_NOTE_CHARS),
      createdAt: new Date(row.created_at).toISOString(),
    });
  }
  return out;
}
