import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import pool from "@/lib/database/db";
import {
  countSeverities,
  normalizeHostForReputation,
  type SeverityCounts,
} from "@/lib/scanner/host-reputation";
import { getEngineConfidence } from "@/lib/scanner/safety-rating";
import { resultMetaIsIncomplete } from "@/lib/scanner/score-findings";
import { scoreOptionsOf } from "@/lib/scanner/score-findings";
import { getSiteGrade, isSiteGrade } from "@/lib/scanner/site-grade";
import { APP_NAME } from "@/lib/config/constants";
import { coveringDomainCandidates } from "@/lib/domains/covering";
import { publicNotApplicable, publicTarget } from "@/lib/api/v4/adapters/scan";
import type { V4Scan } from "@/lib/api/v4/public-types";
import { WHOLE_SCAN_SQL } from "@/lib/shared/publishable-scan-sql";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { getClientIp, rateLimitIpKey } from "@/lib/api/request-utils";
import {
  limitedView,
  strangerFindings,
  strangerHeaders,
  STRANGER_META_KEYS,
  type LimitedView,
} from "@/lib/shared/stranger-view";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";

/**
 * GET /api/v3/host/[hostname]
 *
 * Public, no login required: backs the public report page at
 * /host/[hostname] (app/host/[hostname]/page.tsx), the
 * securityheaders.com/SSL-Labs-style feature where a host's latest public
 * scan is viewable by anyone at a stable URL. Reads host_reputation
 * directly -- the SAME table GET /api/v3/scan/reputation reads for the
 * browser extension's popup, just without that route's auth requirement,
 * since this one is meant to be shared and crawled.
 *
 * Never reflects a scan its owner marked private: every upsertHostReputation
 * call site (lib/scanner/scan-jobs.ts, app/api/v3/scan/bulk/route.ts,
 * app/api/v3/scan/authenticated/route.ts) already skips non-public scans,
 * and PATCH /api/v3/history/[id] deletes the host_reputation row outright
 * when the scan that sourced it is flipped from public to private.
 */
export interface HostReportData {
  known: boolean;
  host: string;
  dangerScore: number | null;
  severityCounts: SeverityCounts | null;
  findings: Vulnerability[];
  responseHeaders: Record<string, string> | null;
  lastScannedAt: string | null;
  authenticated: boolean;
  // From host_reputation.result_meta, same source app/api/v3/history/[id]/
  // route.ts reads it from for the owner's own view -- kept in parity so a
  // public host report shows the same detail an owner sees.
  checksRun?: number;
  engineConfidence?: number;
  incomplete?: string[];
  /**
   * The AI scan summary, once the source scan's owner generated one, and only
   * when that owner has verified a domain covering this host. Resolved from
   * the live scan_history row in the GET handler (it is written there
   * on-demand and never copied into the host_reputation snapshot).
   */
  aiSummary?: string;
  /**
   * The rest of host_reputation.result_meta, same source and shape the owner's
   * own view reads. Declared so the shared report renderer surfaces them here
   * too instead of this hand-built shape silently dropping them (which is
   * exactly how the SSL grade went missing on this page). All come from public
   * scans only -- host_reputation never reflects a private scan.
   */
  sslGrade?: ScanResult["sslGrade"];
  siteGrade?: ScanResult["siteGrade"];
  threatIntel?: ScanResult["threatIntel"];
  softwareInventory?: ScanResult["softwareInventory"];
  dnsRecords?: ScanResult["dnsRecords"];
  portScan?: ScanResult["portScan"];
  subdomains?: ScanResult["subdomains"];
  /**
   * The target type and what it set aside, projected as v4 sends them
   * (lib/api/v4/adapters/scan.ts), so the report says why an API's CSP and
   * framing findings do not count. Only ever a detected type: a scan whose
   * type a person chose never becomes the host's row (wholeScanSql).
   */
  target?: V4Scan["target"];
  notApplicable?: V4Scan["notApplicable"];
  /**
   * The same rule-computed tags (lib/tags/auto-tags.ts) a scan owner sees
   * on their own scan, computed from this same findings snapshot at
   * upsertHostReputation time. Always [] for a legacy row that predates
   * this column until its host is scanned again.
   */
  autoTags: string[];
  /**
   * Set when nobody verified the site: only the grade and the header, TLS and
   * DNS results are here (lib/shared/stranger-view.ts).
   */
  limited?: LimitedView;
}

export const GET = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ hostname: string }> },
  ) => {
    try {
      // abuse: unauthenticated and one row per hostname, so without a limiter
      // the whole public-scan corpus (every host anyone has ever scanned
      // publicly, with its full findings) could be walked for free at whatever
      // rate a caller liked. Shares the publicScans bucket with the directory
      // listing at /api/v3/public-scans, which is the same corpus by another
      // door. The badge SVG endpoints are deliberately NOT limited this way:
      // they are embedded in READMEs and fetched through image proxies whose
      // whole traffic arrives from a handful of addresses, so a per-IP cap
      // there would break legitimate badges rather than stop a scraper.
      const ip = await getClientIp();
      const rl = await checkRateLimit({
        key: `host-report:${rateLimitIpKey(ip)}`,
        ...RATE_LIMITS.publicScans,
      });
      if (!rl.allowed) {
        return NextResponse.json(
          { error: "Too many requests. Please slow down." },
          {
            status: 429,
            headers: { "Retry-After": String(rl.retryAfterSeconds) },
          },
        );
      }

      const { hostname: rawHostname } = await params;
      let decoded: string;
      try {
        decoded = decodeURIComponent(rawHostname);
      } catch {
        decoded = rawHostname;
      }
      const host = normalizeHostForReputation(decoded);
      if (!host) {
        return NextResponse.json(
          { error: "Invalid hostname." },
          { status: 400 },
        );
      }

      const result = await pool.query<{
        danger_score: number;
        severity_counts: SeverityCounts;
        response_headers: Record<string, string> | null;
        last_scanned_at: string | Date;
        result_meta: Record<string, unknown> | null;
        authenticated: boolean;
        auto_tags: string[] | null;
        source_scan_id: number | null;
      }>(
        // No findings here. They are by far the widest column and the live
        // source scan below usually supersedes them, so reading both copies
        // detoasted and parsed the same list twice on every report view.
        `SELECT danger_score, severity_counts, response_headers, last_scanned_at, result_meta, authenticated, auto_tags, source_scan_id
       FROM host_reputation
       WHERE host = $1`,
        [host],
      );

      const row = result.rows[0];
      if (!row) {
        const body: HostReportData = {
          known: false,
          host,
          dangerScore: null,
          severityCounts: null,
          findings: [],
          responseHeaders: null,
          lastScannedAt: null,
          authenticated: false,
          autoTags: [],
        };
        return NextResponse.json(body);
      }

      // host_reputation is a snapshot frozen at scan-completion time. Two kinds of
      // data live only on the source scan_history row and never make it into that
      // snapshot: on-demand AI enrichment (result_meta.aiSummary and per-finding
      // aiVerdict, both written to scan_history AFTER the scan finishes), and, for
      // rows created before findings/result_meta were added to host_reputation, the
      // findings and meta themselves (the snapshot defaults them to []/{}, leaving
      // the report showing only the base stats). Resolve the live source scan
      // (public only -- the row is deleted when its scan is made private) and let
      // its findings and result_meta win, falling back to the frozen snapshot when
      // the source scan is missing, private, or predates source_scan_id. Or when
      // its owner has since narrowed it (wholeScanSql): Change type rewrites the
      // row's findings, and that is one account's call, not the host's.
      let liveFindings: Vulnerability[] | null = null;
      let liveMeta: Record<string, unknown> | null = null;
      let ownerVerified = false;
      if (row.source_scan_id != null) {
        try {
          // owner_verified: whether the scan's owner verified a domain covering
          // this host (which decides how much of it a visitor gets). Same zone rule as every
          // other ownership gate, lib/domains/covering.ts.
          const live = await pool.query<{
            findings: Vulnerability[] | null;
            result_meta: Record<string, unknown> | null;
            owner_verified: boolean;
          }>(
            `SELECT findings, result_meta,
                  EXISTS (SELECT 1 FROM domains d
                           WHERE d.status = 'verified'
                             AND d.user_id = scan_history.user_id
                             AND d.domain = ANY($2::text[])) AS owner_verified
             FROM scan_history
            WHERE id = $1 AND is_public = true AND ${WHOLE_SCAN_SQL}`,
            [row.source_scan_id, coveringDomainCandidates(host)],
          );
          const scan = live.rows[0];
          if (scan) {
            if (Array.isArray(scan.findings) && scan.findings.length > 0) {
              liveFindings = scan.findings;
            }
            if (scan.result_meta) liveMeta = scan.result_meta;
            ownerVerified = scan.owner_verified === true;
          }
        } catch (liveErr) {
          console.error(
            `[${APP_NAME}] Host report: source scan lookup failed (using snapshot):`,
            liveErr,
          );
        }
      }

      let findings = liveFindings;
      if (!findings) {
        const snapshot = await pool.query<{ findings: Vulnerability[] | null }>(
          `SELECT findings FROM host_reputation WHERE host = $1`,
          [host],
        );
        findings = snapshot.rows[0]?.findings ?? [];
      }

      // Live meta overrides the snapshot but never drops a field the snapshot had.
      const meta: Record<string, unknown> = {
        ...row.result_meta,
        ...liveMeta,
      };

      // Except the grade and the engine confidence. On the source scan row those
      // are the scanning account's own view: execute-scan leaves out the
      // findings that account marked false positive when it finalises, and the
      // recompute after a verdict does the same. Anyone can scan a host
      // publicly, so reading them from there let a free account rule out a
      // phishing host's criticals and have this page print an A beside the
      // criticals it still lists. The snapshot's copy is computed from every
      // finding (upsertHostReputation) and only a verified owner's verdicts
      // reach it (recomputeScanScore). A snapshot from before the grade was
      // stored gets one from the findings this response serves.
      const snapshotMeta = row.result_meta ?? {};
      meta.siteGrade = isSiteGrade(snapshotMeta.siteGrade)
        ? snapshotMeta.siteGrade
        : snapshotMeta.siteGrade === null
          ? undefined
          : (getSiteGrade(findings, scoreOptionsOf(snapshotMeta)) ?? undefined);
      meta.engineConfidence =
        typeof snapshotMeta.engineConfidence === "number"
          ? snapshotMeta.engineConfidence
          : getEngineConfidence(findings, resultMetaIsIncomplete(meta));

      /**
       * An explicit list, because a spread is not an allowlist.
       *
       * This endpoint is anonymous, and `...meta` handed every key
       * result_meta happens to carry to whoever asked. One of them is
       * `redirect`, which holds { requestedUrl, finalUrl } verbatim, so what the
       * user actually submitted, query string and all, rides along. Scan
       * https://app.example.com/invite?token=SECRET, let it bounce to /login,
       * and the token came back from a public URL. Also
       * spread out were crawl.pages[].scanHistoryId and the authenticated-scan
       * report.
       *
       * This is the same exposure app/api/v3/assets/route.ts already refuses
       * for AUTHENTICATED callers, naming magic-login links and presigned URLs.
       * The page picks its fields by name, so nothing on screen changes: the
       * extra keys were only ever visible to somebody reading the API.
       */
      const PUBLIC_META_KEYS = [
        "checksRun",
        "engineConfidence",
        "incomplete",
        "aiSummary",
        "sslGrade",
        "siteGrade",
        "threatIntel",
        "softwareInventory",
        "dnsRecords",
        "portScan",
        "subdomains",
      ] as const;
      const publicMeta: Record<string, unknown> = {};
      for (const key of PUBLIC_META_KEYS) {
        if (meta[key] !== undefined) publicMeta[key] = meta[key];
      }
      if (meta.target !== undefined) {
        publicMeta.target = publicTarget(meta.target);
      }
      if (meta.notApplicable !== undefined) {
        publicMeta.notApplicable = publicNotApplicable(meta.notApplicable);
      }

      // The same body for every visitor until the host is next scanned. Only a
      // known host: "not scanned yet" costs one primary-key lookup to answer, and
      // caching it would keep telling someone who has just scanned this host
      // that nobody has.
      const headers = {
        "Cache-Control": "public, max-age=60, stale-while-revalidate=300",
      };

      if (!ownerVerified) {
        const shown = strangerFindings(findings);
        const shownMeta = Object.fromEntries(
          STRANGER_META_KEYS.filter((key) => meta[key] !== undefined).map(
            (key) => [key, meta[key]],
          ),
        );
        const body: HostReportData = {
          known: true,
          host,
          severityCounts: countSeverities(shown),
          findings: shown,
          responseHeaders: strangerHeaders(row.response_headers),
          lastScannedAt: new Date(row.last_scanned_at).toISOString(),
          authenticated: row.authenticated || false,
          autoTags: [],
          ...shownMeta,
          dangerScore: row.danger_score,
          limited: limitedView(findings),
        };
        return NextResponse.json(body, { headers });
      }

      const body: HostReportData = {
        known: true,
        host,
        dangerScore: row.danger_score,
        severityCounts: row.severity_counts,
        findings,
        responseHeaders: row.response_headers || null,
        lastScannedAt: new Date(row.last_scanned_at).toISOString(),
        authenticated: row.authenticated || false,
        autoTags: row.auto_tags || [],
        ...publicMeta,
      };
      return NextResponse.json(body, { headers });
    } catch (error) {
      console.error(`[${APP_NAME}] Host report lookup error:`, error);
      return NextResponse.json(
        { error: "An unexpected error occurred while looking up this host." },
        { status: 500 },
      );
    }
  },
);
