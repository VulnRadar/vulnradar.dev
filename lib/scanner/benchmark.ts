/**
 * Where one result's danger score sits among other sites', as "lower risk
 * than N% of sites scanned here".
 *
 * Privacy first: the distribution is scores only, one per host, and the answer
 * never names, counts or links another host. Below BENCHMARK_MIN_HOSTS it
 * says nothing at all, because a percentile over a handful of sites can be
 * worked back to the sites (owner decision R5), so a small self-hosted
 * instance simply shows no benchmark. The sample size it does report is
 * rounded down to a step of 50 for the same reason.
 *
 * Computed from rows the product already stores, at most once every six hours
 * per process. No table, no service, nothing recorded about who asked.
 */
import pool from "@/lib/database/db";
import { PUBLIC_HOST_SQL } from "@/lib/database/sql-fragments";
import { globalSingleton } from "@/lib/runtime/global-singleton";
import { resultMetaIsIncomplete, SCORE_VERSION } from "./score-findings";

export const BENCHMARK_MIN_HOSTS = 100;
export const BENCHMARK_SAMPLE_STEP = 50;
export const BENCHMARK_REFRESH_MS = 6 * 60 * 60 * 1000;

export type Benchmark =
  | { available: true; betterThan: number; sample: number }
  | { available: false };

/**
 * result_meta keys that mean the score does not describe the whole site: the
 * scan ran a chosen subset of scanners, it is a crawl's roll-up rather than
 * one page, or there was no page behind it to check.
 */
const PARTIAL_META_KEYS = [
  "scanners",
  "crawl",
  "pageUnreachable",
  "pageBlocked",
] as const;

/**
 * The latest qualifying scan of every host in the last 90 days, across all
 * accounts. The host is the one the public host report keys on
 * (PUBLIC_HOST_SQL: port, userinfo and a leading "www." left off, lowercased),
 * so the http and https spelling of a site, and www and the bare name, are one
 * sample. Crawl page rows, GitHub repo scans and signed-in scans (they grade
 * the surface behind a login, not the public site this describes) are not
 * site results, and a score from an older grade curve (SCORE_VERSION) is not
 * on the same scale; the WHERE mirrors benchmarkScore below. The host column
 * is only there to pick one row per host: nothing outside this module ever
 * reads it. target_type splits the samples afterwards, so an API is only ever
 * ranked against APIs and a site against sites; a row from before the column
 * (NULL) is only compared with others like it.
 */
export const BENCHMARK_DISTRIBUTION_SQL = `
  SELECT DISTINCT ON (host) host, score, target_type FROM (
    SELECT ${PUBLIC_HOST_SQL} AS host,
           (result_meta->>'dangerScore')::float8 AS score,
           target_type, scanned_at, id
      FROM scan_history
     WHERE status = 'completed'
       AND scanned_at > NOW() - INTERVAL '90 days'
       AND crawl_parent_id IS NULL
       AND authenticated IS NOT TRUE
       AND scan_type IS DISTINCT FROM 'github'
       AND jsonb_typeof(result_meta->'dangerScore') = 'number'
       AND result_meta->'scoreVersion' = '${SCORE_VERSION}'::jsonb
       AND COALESCE(result_meta->'incomplete', '[]'::jsonb) = '[]'::jsonb
       AND NOT (result_meta ?| ARRAY['${PARTIAL_META_KEYS.join("', '")}'])
  ) candidates
  WHERE host IS NOT NULL
  ORDER BY host, scanned_at DESC, id DESC`;

export interface BenchmarkSubject {
  status?: string | null;
  result_meta: Record<string, unknown> | null;
  crawl_parent_id?: number | null;
  scan_type?: string | null;
  authenticated?: boolean | null;
  target_type?: string | null;
}

/** The danger score of a scan that may be placed on the distribution, or null. */
export function benchmarkScore(scan: BenchmarkSubject): number | null {
  const meta = scan.result_meta;
  if ((scan.status ?? "completed") !== "completed" || !meta) return null;
  if (scan.crawl_parent_id != null || scan.scan_type === "github") return null;
  if (scan.authenticated) return null;
  if (resultMetaIsIncomplete(meta)) return null;
  if (PARTIAL_META_KEYS.some((key) => key in meta)) return null;
  if (meta.scoreVersion !== SCORE_VERSION) return null;
  const score = meta.dangerScore;
  return typeof score === "number" && Number.isFinite(score) ? score : null;
}

/** `sorted` ascending. Lower danger is better, so "better than" counts higher. */
export function placeOnDistribution(
  score: number,
  sorted: number[],
): Benchmark {
  const n = sorted.length;
  if (n < BENCHMARK_MIN_HOSTS) return { available: false };
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (sorted[mid] <= score) lo = mid + 1;
    else hi = mid;
  }
  return {
    available: true,
    betterThan: Math.floor(((n - lo) * 100) / n),
    sample: Math.floor(n / BENCHMARK_SAMPLE_STEP) * BENCHMARK_SAMPLE_STEP,
  };
}

/** Samples by target type; "" holds the rows from before classification. */
type Distributions = Map<string, number[]>;

interface DistributionCache {
  scores: Distributions | null;
  at: number;
  pending: Promise<Distributions> | null;
}

const cache = globalSingleton<DistributionCache>(
  "vulnradar.scanner.benchmark.distribution",
  () => ({ scores: null, at: 0, pending: null }),
);

async function distributions(): Promise<Distributions> {
  if (cache.scores && Date.now() - cache.at < BENCHMARK_REFRESH_MS) {
    return cache.scores;
  }
  // Concurrent callers share one query rather than each starting their own.
  cache.pending ??= pool
    .query<{ score: number; target_type?: string | null }>(
      BENCHMARK_DISTRIBUTION_SQL,
    )
    .then(({ rows }) => {
      const byType: Distributions = new Map();
      for (const r of rows) {
        const key = r.target_type ?? "";
        const list = byType.get(key) ?? [];
        list.push(Number(r.score));
        byType.set(key, list);
      }
      for (const list of byType.values()) list.sort((a, b) => a - b);
      cache.scores = byType;
      cache.at = Date.now();
      return byType;
    })
    .finally(() => {
      cache.pending = null;
    });
  return cache.pending;
}

/**
 * The scores of every sample of one target type, ascending, recomputed once
 * the cached copy is stale. No type means the scans from before
 * classification.
 */
export async function scoreDistribution(
  targetType?: string | null,
): Promise<number[]> {
  return (await distributions()).get(targetType ?? "") ?? [];
}

/** The type a scan was graded as: the column, or result_meta for a row read without it. */
function targetTypeOf(scan: BenchmarkSubject): string | null {
  if (scan.target_type) return scan.target_type;
  const target = scan.result_meta?.target;
  return target && typeof target === "object" && "type" in target
    ? String(target.type)
    : null;
}

export async function benchmarkForScan(
  scan: BenchmarkSubject,
): Promise<Benchmark> {
  const score = benchmarkScore(scan);
  if (score === null) return { available: false };
  return placeOnDistribution(
    score,
    await scoreDistribution(targetTypeOf(scan)),
  );
}

export function __resetBenchmarkCacheForTests(): void {
  cache.scores = null;
  cache.at = 0;
  cache.pending = null;
}
