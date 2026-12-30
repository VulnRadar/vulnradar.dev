/**
 * Host-level reputation cache: "has any VulnRadar user ever scanned this
 * host, and what did the latest scan find." Feeds the browser extension's
 * popup (GET /api/v3/scan/reputation), which shows up when a user visits a
 * site, similar to a password manager offering to save a login.
 *
 * `host_reputation` is keyed by the normalized root domain with NO user_id
 * column at all -- intentionally not tied to who scanned it. It is
 * public-safety data about a website, not personal data about who ran the
 * scan, so it must survive a user deleting their own scan history,
 * downgrading plans, or deleting their account entirely. See the matching
 * comments in lib/database/cleanup.ts and app/api/v3/data-request/route.ts,
 * and the table's creation site in instrumentation.ts.
 *
 * Every path that finishes a scan and writes to scan_history calls
 * `upsertHostReputation` so the cached row always reflects the most recent
 * scan of that host by anyone: lib/scanner/scan-jobs.ts's
 * finalizeScanSuccess (single-URL and crawl scans, run from the web app or
 * via API key), plus app/api/v3/scan/bulk/route.ts and
 * app/api/v3/scan/authenticated/route.ts, which write scan_history directly
 * instead of going through that shared function.
 */

import { isIP } from "net";
import pool from "@/lib/database/db";
import {
  hostOfUrlSql,
  URL_ORIGIN_PATH_SQL,
} from "@/lib/database/sql-fragments";
import {
  ownerVerifiedSql,
  WHOLE_SCAN_SQL,
} from "@/lib/shared/publishable-scan-sql";
import { strangerVisible } from "@/lib/shared/stranger-view";
import { RATING_FINDINGS_SQL } from "./rating-findings-sql";
import {
  getDangerScore,
  getSafetyRating,
  type SafetyRating,
} from "./safety-rating";
import { computeAutoTags } from "@/lib/tags/auto-tags";
import { APP_NAME } from "@/lib/config/constants";
import {
  resultMetaIsIncomplete,
  scoreFindings,
  scoreMeta,
} from "./score-findings";
import type { Vulnerability } from "./types";

const NO_SUPPRESSION: ReadonlySet<string> = new Set();

export interface SeverityCounts {
  critical: number;
  high: number;
  medium: number;
  low: number;
  info: number;
}

export function countSeverities(
  findings: readonly Pick<Vulnerability, "severity">[],
): SeverityCounts {
  const counts: SeverityCounts = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
    info: 0,
  };
  for (const f of findings) {
    if (Object.hasOwn(counts, f.severity)) {
      counts[f.severity as keyof SeverityCounts] += 1;
    }
  }
  return counts;
}

/**
 * Normalize a raw host or full URL string into the exact-hostname key
 * host_reputation is keyed by: strip protocol/path/port, lowercase, and
 * strip a leading "www." (the one collapse that's safe -- "www.example.com"
 * and "example.com" are conventionally the same site).
 *
 * Deliberately does NOT collapse to the registrable/organizational domain
 * the way lib/scanner/root-domain.ts's extractRootDomain does for crawl
 * scoping and subdomain enumeration. Reputation is per-host, not per-
 * organization: panel.vulnradar.dev finding a critical vuln says nothing
 * about vulnradar.dev's own security posture (different app, different
 * team, maybe a different security story entirely), so collapsing them
 * onto one host_reputation row -- which is exactly what calling
 * extractRootDomain here used to do -- made the extension's popup report
 * one subdomain's scan result for every other subdomain of the same site.
 * The path/query in a URL is correctly ignored (reputation is host-level,
 * not page-level); the subdomain label is not.
 *
 * Returns null for anything that isn't a domain-shaped hostname (a raw IP
 * literal, or unparseable input): host_reputation only ever tracks domains,
 * since the feature is "reputation of a website you're visiting," not of a
 * bare IP address.
 */
export function normalizeHostForReputation(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;

  let hostname: string;
  try {
    const hasScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed);
    const url = new URL(hasScheme ? trimmed : `https://${trimmed}`);
    // URL.hostname keeps the brackets for an IPv6 literal ("[::1]"), which
    // net.isIP() does not recognize as an IP -- strip them before the check.
    hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  } catch {
    return null;
  }

  if (!hostname || isIP(hostname)) return null;
  return hostname.replace(/^www\./, "");
}

export interface UpsertHostReputationParams {
  /** The scanned URL (or a bare hostname); normalized before storage. */
  url: string;
  /**
   * The FULL findings array, same shape scan_history stores -- this is a
   * standalone copy, not a reference, so the reputation row keeps showing
   * real findings even after the owning scan_history row is retained-out
   * or the account that ran it is deleted.
   */
  findings: Vulnerability[];
  /**
   * The scan's own summary. Not used for the row: since execute-scan applies
   * the owner's false-positive verdicts at finalise, the summary (like the
   * dangerScore, siteGrade, safetyRating and engineConfidence in
   * `resultMeta`) is the scanning account's private view, and this row is
   * public. Everything it shows is computed from `findings` here instead.
   */
  summary?: Partial<SeverityCounts>;
  /** Same shape as scan_history.response_headers; optional since not every caller has it handy. */
  responseHeaders?: Record<string, string> | null;
  /** The scan_history row this result came from, for the deep link. Null if unavailable. */
  scanId: number | null;
  scannedAt: string | Date;
  /**
   * Same shape as scan_history.result_meta (checksRun, engineConfidence,
   * incomplete, and for crawl scans, crawl) -- lets the public /host/[hostname]
   * page show the same "N checks run" detail /shared/[token] already does,
   * instead of always falling back to a generic total. Optional: bulk and
   * authenticated-session scans don't compute this today, so they fall back
   * to {} (the UI's own TOTAL_CHECKS_LABEL fallback handles the rest).
   */
  resultMeta?: Record<string, unknown>;
  /** Same as scan_history.authenticated. Defaults to false for callers that don't track it. */
  authenticated?: boolean;
}

/**
 * Upsert the host-level reputation row for whatever host `url` belongs to,
 * unconditionally overwriting with the freshest result -- there is no
 * "worse wins" merge logic, the row always reflects the latest scan.
 *
 * Fire-and-forget safe: never throws, only logs. A missed or failed upsert
 * only means the extension's popup shows stale data next time, never a
 * broken scan, so every call site can invoke this without awaiting it.
 */
export async function upsertHostReputation(
  params: UpsertHostReputationParams,
): Promise<void> {
  const {
    url,
    findings,
    responseHeaders,
    scanId,
    scannedAt,
    resultMeta,
    authenticated,
  } = params;

  const host = normalizeHostForReputation(url);
  if (!host) return;

  // From the findings, never from the caller's summary or resultMeta: those
  // carry the scanning account's own false-positive verdicts, and letting
  // them into this row is how a free account scanning a phishing host,
  // marking its findings false positive and rescanning used to make the
  // extension and /host call it safe. A verified owner's verdicts reach the
  // row through recomputeScanScore instead, which checks that first.
  const severityCounts = countSeverities(findings);
  const score = scoreFindings(findings, NO_SUPPRESSION, {
    incomplete: resultMetaIsIncomplete(resultMeta),
  });
  const dangerScore = score.dangerScore;
  const publicMeta: Record<string, unknown> = {
    ...resultMeta,
    ...scoreMeta(score),
  };
  // diffAgainst names the scanning account's own previous scan and what
  // changed since it, which is nobody else's business. previousGrade is that
  // scan's grade, scored under the account's own false-positive verdicts.
  delete publicMeta.diffAgainst;
  delete publicMeta.previousGrade;
  // Shown to the scan's owner only. A public row is about somebody else's
  // site, and nobody has decided to publish this about it.
  delete publicMeta.scamCheck;
  // Same taxonomy a scan owner's own auto-tags come from (lib/tags/
  // auto-tags.ts), run against the same findings this row is about to
  // store. Base rules only, no admin-promoted rules or the AI fallback --
  // both need their own DB round-trip, and this stays a fast,
  // dependency-light write like the rest of this function.
  const autoTags = computeAutoTags(findings);
  const scannedAtIso =
    scannedAt instanceof Date ? scannedAt.toISOString() : scannedAt;

  try {
    await pool.query(
      `INSERT INTO host_reputation
         (host, danger_score, severity_counts, last_scanned_at, source_scan_id, findings, response_headers, result_meta, authenticated, scanned_url, auto_tags)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
       ON CONFLICT (host) DO UPDATE SET
         danger_score = EXCLUDED.danger_score,
         severity_counts = EXCLUDED.severity_counts,
         last_scanned_at = EXCLUDED.last_scanned_at,
         source_scan_id = EXCLUDED.source_scan_id,
         findings = EXCLUDED.findings,
         response_headers = EXCLUDED.response_headers,
         result_meta = EXCLUDED.result_meta,
         authenticated = EXCLUDED.authenticated,
         scanned_url = EXCLUDED.scanned_url,
         auto_tags = EXCLUDED.auto_tags`,
      [
        host,
        dangerScore,
        JSON.stringify(severityCounts),
        scannedAtIso,
        scanId,
        JSON.stringify(findings),
        responseHeaders ? JSON.stringify(responseHeaders) : null,
        JSON.stringify(publicMeta),
        authenticated ?? false,
        url,
        JSON.stringify(autoTags),
      ],
    );
  } catch (err) {
    console.error(
      `[${APP_NAME}] Failed to upsert host_reputation (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
  }
}

/**
 * The two spellings of a page's origin and path that a stored scan can carry:
 * with and without a trailing slash. The query string and fragment are cut
 * off, because the browser extension asks about a page by origin and path
 * alone (they are where session tokens and personal data live), so a scan
 * stored as https://example.com/page?utm=1 has to answer a lookup for
 * https://example.com/page. A bare host gets https:// first, as
 * lib/scanner/execute-scan.ts's normalizeUrl does before a URL is stored.
 *
 * Null for anything that is not an http or https address, which no scan has.
 */
export function originPathVariants(input: string): [string, string] | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)
    ? trimmed
    : `https://${trimmed}`;
  let url: URL;
  try {
    url = new URL(withScheme);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  const asked = url.origin + url.pathname;
  const other = asked.endsWith("/") ? asked.slice(0, -1) : `${asked}/`;
  return [asked, other];
}

export interface ExactUrlReputationResult {
  /**
   * The scanned page's origin and path, as the scan stored them, never with
   * the stored query string. Matching ignores the query, so the scan found
   * can carry one the caller never sent, and it is someone else's URL: a
   * token in it must not travel to whoever asks about the page
   * (AUDIT-009#reputation-01).
   */
  url: string;
  dangerScore: number;
  /**
   * The single canonical tier (lib/scanner/safety-rating.ts's
   * getSafetyRating), computed here from the full findings array so every
   * consumer of this result (web app, extension, webhooks, emails) shows
   * the SAME verdict instead of re-deriving its own threshold from
   * severityCounts -- a raw "high > 0" style re-derivation can't tell a
   * high-severity EXPLOITABLE finding from a high-severity HARDENING one
   * (e.g. a lone "Missing HSTS"), so it flags "review before trusting"
   * for hosts the canonical scorer would call safe. See the extension's
   * reputation-card.ts for the exact bug this field was added to fix.
   */
  verdict: SafetyRating;
  severityCounts: SeverityCounts;
  lastScannedAt: string;
  scanId: number;
  /** The same scan's opaque id, the one every scan URL and v4 use. */
  scanPublicId: string | null;
}

/**
 * Reputation for the EXACT page a caller is asking about, not just its
 * host -- distinct from host_reputation's "latest scan of anything on this
 * host" aggregate. A host like github.com hosts millions of unrelated
 * pages; showing one repo's scan result while browsing a completely
 * different repo on the same host is misleading. This is the first thing
 * GET /api/v3/scan/reputation now tries before falling back to the
 * host-level cache.
 *
 * "Exact" means the same origin and path (see originPathVariants), compared
 * through URL_ORIGIN_PATH_SQL so the lookup is the expression
 * idx_scan_history_public_origin_path is built on. It used to be
 * `WHERE url = $1`, so a scan stored with a query string never matched the
 * extension, which stopped sending one, and a trailing slash on either side
 * was a miss too.
 *
 * Reads scan_history directly (no new table) since it already has
 * everything needed: url, findings, summary, scanned_at, is_public. Scoped
 * to `is_public = true` for the same reason upsertHostReputation only
 * writes host_reputation for public scans (see
 * lib/scanner/scan-jobs.ts's finalizeScanSuccess) -- this is a
 * public-safety lookup any visitor to a site can trigger, so a scan its
 * owner explicitly kept private must never be exposed through it, exact-URL
 * match or not.
 *
 * A scan narrowed by its owner (wholeScanSql) is skipped, so the page falls
 * back to an earlier whole scan or to the host row: the popup is the first
 * place a 'dns-only' scan of somebody else's site would show a clean verdict.
 *
 * Only the four fields the rating reads leave the database
 * (RATING_FINDINGS_SQL): this runs for every page an extension user opens,
 * and the stored findings carry tens of KB of descriptions and fixes.
 */
export async function getExactUrlReputation(
  rawUrl: string,
  /** The caller, who sees the full counts of a scan they ran themselves. */
  viewerId: number | null = null,
): Promise<ExactUrlReputationResult | null> {
  const variants = originPathVariants(rawUrl);
  if (!variants) return null;

  try {
    const result = await pool.query<{
      id: number;
      public_id: string | null;
      origin_path: string;
      findings: unknown;
      scanned_at: string | Date;
      full_view: boolean;
    }>(
      `SELECT id, public_id, ${URL_ORIGIN_PATH_SQL} AS origin_path,
              ${RATING_FINDINGS_SQL} AS findings, scanned_at,
              (user_id = $2::int OR ${ownerVerifiedSql("scan_history.user_id", hostOfUrlSql("url"))}) AS full_view
       FROM scan_history
       WHERE ${URL_ORIGIN_PATH_SQL} = ANY($1::text[])
         AND is_public = true AND status = 'completed'
         AND ${WHOLE_SCAN_SQL}
       ORDER BY scanned_at DESC, (crawl_parent_id IS NOT NULL)
       LIMIT 1`,
      [variants, viewerId],
    );

    const row = result.rows[0];
    if (!row) return null;

    const rawFindings =
      typeof row.findings === "string"
        ? JSON.parse(row.findings)
        : row.findings;
    const findings = (
      Array.isArray(rawFindings) ? rawFindings : []
    ) as Vulnerability[];

    // Counted from the findings, not read from scan_history.summary: the
    // summary is the scan owner's private view, with the findings they marked
    // false positive left out (lib/scanner/recompute-scan-score.ts). This is
    // a public lookup, so it reports what the scan recorded, from the same
    // array the verdict and danger score come from.
    return {
      url: row.origin_path,
      dangerScore: getDangerScore(findings),
      verdict: getSafetyRating(findings),
      severityCounts: countSeverities(
        row.full_view === true ? findings : strangerVisible(findings),
      ),
      lastScannedAt:
        row.scanned_at instanceof Date
          ? row.scanned_at.toISOString()
          : new Date(row.scanned_at).toISOString(),
      scanId: row.id,
      scanPublicId: row.public_id ?? null,
    };
  } catch (err) {
    console.error(
      `[${APP_NAME}] Exact-URL reputation lookup failed (non-fatal):`,
      err instanceof Error ? err.message : err,
    );
    return null;
  }
}
