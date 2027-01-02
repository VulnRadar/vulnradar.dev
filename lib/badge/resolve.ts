/**
 * What a badge token shows: the scan it resolves to, the values the badge can
 * print from it, and the options saved with the badge. The public image
 * (app/api/badge/[token]) and the builder's preview
 * (app/api/internal/badge/site) both call this, so the preview and the embed
 * can never describe different scans.
 */
import pool from "@/lib/database/db";
import {
  getDangerScore,
  getSafetyRating,
  type SafetyRating,
} from "@/lib/scanner/safety-rating";
import { scoreOptionsOf } from "@/lib/scanner/score-findings";
import {
  getSiteGrade,
  isSiteGrade,
  NOT_GRADED_SQL,
} from "@/lib/scanner/site-grade";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  BADGE_SCAN_JOIN_SQL,
  LIVE_BADGE_SQL,
  LIVE_SHARE_LINK_SQL,
  ownerVerifiedSql,
  wholeScanSql,
} from "@/lib/shared/publishable-scan-sql";
import { hostOfUrlSql } from "@/lib/database/sql-fragments";
import {
  BASELINE_BADGE_MAX_AGE_DAYS,
  parseBadgeOptions,
  type BadgeOptions,
} from "./options";
import type { BadgeData, BaselineBadge } from "./svg";

const SAFETY_RATINGS: readonly SafetyRating[] = ["safe", "caution", "unsafe"];

/**
 * The values the scan stored in result_meta, never the findings: a row that
 * stored them is drawn without detoasting and parsing its findings array.
 * Rating and grade come out as text so a malformed value degrades to
 * "recount from the findings" rather than throwing on a public image route.
 */
const BADGE_COLUMNS = `sh.id, sh.url, sh.scanned_at,
       sh.result_meta->>'safetyRating' AS safety_rating,
       sh.result_meta->>'siteGrade' AS site_grade,
       ${NOT_GRADED_SQL} AS not_graded,
       sh.result_meta->'incomplete' AS incomplete,
       sh.result_meta->'dangerScore' AS danger_score,
       sh.result_meta->'checksRun' AS checks_run,
       sh.result_meta->'scoreVersion' AS score_version`;

interface BadgeRow {
  id: number;
  url: string;
  scanned_at: string | Date;
  safety_rating: string | null;
  site_grade: string | null;
  not_graded?: boolean;
  incomplete?: unknown;
  danger_score: unknown;
  checks_run: unknown;
  score_version: unknown;
  /** Null for a per-scan share link, which has no host_badges row. */
  options: unknown;
  /** Only on the badge fallback: a 'global' badge landed on someone else's scan. */
  foreign_scan?: boolean;
  /** Also only there: what a Baseline badge needs to show a grade. */
  domain_verified?: boolean;
  whole_scan?: boolean;
  rules_version?: string | null;
}

export type ResolvedBadge =
  | { kind: "expired" }
  | {
      kind: "ok";
      /** Null renders the legacy badge. */
      options: BadgeOptions | null;
      data: BadgeData & { status: SafetyRating };
      /** result_meta.scoreVersion of the scan; null predates version 2. */
      scoreVersion: number | null;
    };

const num = (v: unknown): number | null =>
  typeof v === "number" && Number.isFinite(v) ? v : null;

export function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname || null;
  } catch {
    return null;
  }
}

/**
 * The grade a Baseline badge shows. Every finding counts, the ones the owner
 * marked as a false positive too: a mark nobody else checked cannot raise a
 * grade shown on the owner's own site. Only a whole scan graded by these rules
 * has one, for a domain its owner still has verified.
 */
function baselineOf(row: BadgeRow, findings: Vulnerability[]): BaselineBadge {
  if (!row.domain_verified) return { refused: "unverified" };
  const age = Date.now() - new Date(row.scanned_at).getTime();
  if (age > BASELINE_BADGE_MAX_AGE_DAYS * 86_400_000)
    return { refused: "outdated" };
  const grade =
    row.whole_scan && row.rules_version
      ? getSiteGrade(findings, scoreOptionsOf({ incomplete: row.incomplete }))
      : null;
  return grade ? { grade } : { refused: "ungraded" };
}

/** `preview` also works out the Baseline grade for a badge not saved as one yet. */
export async function resolveBadge(
  tokenHash: string,
  { preview = false }: { preview?: boolean } = {},
): Promise<ResolvedBadge> {
  let result = await pool.query<BadgeRow>(
    `SELECT ${BADGE_COLUMNS}, NULL::jsonb AS options
     FROM scan_history sh
     WHERE ${LIVE_SHARE_LINK_SQL}`,
    [tokenHash],
  );

  // Not a per-scan share token: try the auto-updating host_badges token. It
  // follows whichever publishable scan of its URL ran most recently BY DATE,
  // not the best-ever result, so an embed keeps reflecting reality without
  // the owner swapping the embed code. Scoped to the owner's own scans unless
  // they opted into hb.scope = 'global' (lib/shared/publishable-scan-sql.ts).
  if (result.rows.length === 0) {
    result = await pool.query<BadgeRow>(
      `SELECT ${BADGE_COLUMNS}, hb.options, sh.user_id <> hb.user_id AS foreign_scan,
              ${ownerVerifiedSql("hb.user_id", hostOfUrlSql("sh.url"))} AS domain_verified,
              (${wholeScanSql("sh")}) AS whole_scan,
              sh.result_meta->'gradeRules'->>'version' AS rules_version
       FROM ${BADGE_SCAN_JOIN_SQL}
       WHERE ${LIVE_BADGE_SQL}
         AND (hb.options->>'label' IS DISTINCT FROM 'baseline' OR (${wholeScanSql("sh")}))
       ORDER BY sh.scanned_at DESC
       LIMIT 1`,
      [tokenHash],
    );
  }

  if (result.rows.length === 0) return { kind: "expired" };
  const row = result.rows[0];

  const parsed = row.options == null ? null : parseBadgeOptions(row.options);
  const options = parsed?.ok ? parsed.options : null;

  // A stranger's stored values leave out the findings they marked false
  // positive. The report behind a global badge recounts their scan from its
  // findings, so the colour, the grade and the risk do too (decision B5).
  const foreign = row.foreign_scan === true;
  const storedRating = foreign
    ? undefined
    : SAFETY_RATINGS.find((r) => r === row.safety_rating);
  const storedGrade =
    !foreign && isSiteGrade(row.site_grade) ? row.site_grade : null;
  const storedRisk = foreign ? null : num(row.danger_score);
  const wantsRisk = options?.parts.includes("risk") === true;
  // A per-scan share link has no badge row, so no Baseline badge either.
  const wantsBaseline =
    row.foreign_scan !== undefined &&
    (preview || options?.label === "baseline");

  let findings: Vulnerability[] | null = null;
  const graded = storedGrade !== null || (!foreign && row.not_graded === true);
  if (
    !storedRating ||
    !graded ||
    wantsBaseline ||
    (wantsRisk && storedRisk === null)
  ) {
    const legacy = await pool.query<{ findings: unknown }>(
      `SELECT findings FROM scan_history WHERE id = $1`,
      [row.id],
    );
    // Deleted between the two reads: no findings is not a clean A+.
    if (legacy.rows.length === 0) return { kind: "expired" };
    const raw = legacy.rows[0].findings;
    findings = typeof raw === "string" ? JSON.parse(raw) : raw || [];
  }

  return {
    kind: "ok",
    options,
    data: {
      status: storedRating ?? getSafetyRating(findings ?? []),
      grade: graded
        ? storedGrade
        : getSiteGrade(
            findings ?? [],
            scoreOptionsOf({ incomplete: row.incomplete }),
          ),
      scannedAt: new Date(row.scanned_at).toISOString(),
      dangerScore: storedRisk ?? (findings ? getDangerScore(findings) : null),
      checksRun: num(row.checks_run),
      host: hostOf(row.url),
      ...(wantsBaseline && { baseline: baselineOf(row, findings ?? []) }),
    },
    scoreVersion: num(row.score_version),
  };
}
