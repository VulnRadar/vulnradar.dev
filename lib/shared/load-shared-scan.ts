import { createHash } from "node:crypto";
import pool from "@/lib/database/db";
import { publicNotApplicable, publicTarget } from "@/lib/api/v4/adapters/scan";
import { publicRole } from "@/lib/auth/permissions-client";
import { getCachedSubdomainSnapshot } from "@/lib/scanner/subdomain-cache";
import { countSeverities } from "@/lib/scanner/host-reputation";
import { attachOwnerNotes } from "@/lib/scanner/remediation-store";
import { scoreOptionsOf, scoreFindings } from "@/lib/scanner/score-findings";
import type { Vulnerability } from "@/lib/scanner/types";
import {
  BADGE_LIMITED_SQL,
  BADGE_SCAN_JOIN_SQL,
  LIVE_BADGE_SQL,
  LIVE_SHARE_LINK_SQL,
  SHARE_LIMITED_SQL,
} from "@/lib/shared/publishable-scan-sql";
import {
  limitedView,
  strangerFindings,
  strangerHeaders,
  STRANGER_META_KEYS,
} from "@/lib/shared/stranger-view";

/**
 * The result_meta keys a share link is allowed to publish, spelled out
 * because a spread is not an allowlist.
 *
 * Anyone holding the token reads this response, and `...meta` handed them
 * every key result_meta happened to carry. Three of those are not part of
 * the report: `crawl.pages[].scanHistoryId` (internal primary keys of the
 * owner's other scan rows, which the crawl panel never reads), `authReport`
 * (the login outcome of an authenticated run, which nothing on the shared
 * page renders), and `checksErrored` (an operator signal that a detector
 * threw). A key added to result_meta later would have joined them
 * automatically. This is the same fix already applied to the anonymous host
 * report at app/api/v3/host/[hostname]/route.ts.
 *
 * `redirect` and `crawl` are handled separately below: both are rendered by
 * the page, and both need more than a copy.
 */
const PUBLIC_META_KEYS = [
  "checksRun",
  "dangerScore",
  "engineConfidence",
  "incomplete",
  "aiSummary",
  "sslGrade",
  "siteGrade",
  "gradeRules",
  "threatIntel",
  "softwareInventory",
  "dnsRecords",
  "portScan",
  "subdomains",
  "screenshot",
  // The API quality report of an API scan: built from the same responses and
  // findings the share already publishes, and the result page renders it.
  "apiQuality",
] as const;

/**
 * The crawl summary minus the per-page `scanHistoryId`.
 *
 * components/scanner/crawl-pages-info.tsx declares the five fields it reads
 * (url, findings, findings_count, summary, duration) and scanHistoryId is
 * not among them: it rode along only because the whole object was spread.
 * Rebuilt by name for the same reason PUBLIC_META_KEYS exists, so a field
 * added to the crawl record at scan time is not published by default.
 *
 * `pagesUnreachable` is published, as `{ url, reason }` and nothing else: the
 * panel lists those pages as not read, and without them the counts a shared
 * report shows would not add up and the pages the crawl never saw would
 * simply be missing from it. Rows saved before the field existed lack it,
 * and stay without it.
 */
function publicCrawl(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const crawl = raw as Record<string, unknown>;
  const pages = Array.isArray(crawl.pages) ? crawl.pages : [];
  const unreachable = Array.isArray(crawl.pagesUnreachable)
    ? crawl.pagesUnreachable
    : null;
  return {
    pagesDiscovered: crawl.pagesDiscovered,
    pagesScanned: crawl.pagesScanned,
    pagesSkipped: crawl.pagesSkipped,
    ...(unreachable
      ? {
          pagesUnreachable: unreachable.map((entry) => {
            const page = (entry ?? {}) as Record<string, unknown>;
            return { url: page.url, reason: page.reason };
          }),
        }
      : {}),
    pages: pages.map((entry) => {
      const page = (entry ?? {}) as Record<string, unknown>;
      return {
        url: page.url,
        findings: page.findings ?? [],
        findings_count: page.findings_count ?? 0,
        summary: page.summary ?? {},
        duration: page.duration ?? 0,
      };
    }),
  };
}

/**
 * The public report behind a share token, exactly as /shared/<token> shows
 * it, or null when the token is malformed, unknown, revoked or expired, or
 * names a scan that never finished. The one place that decides what a share
 * link publishes: the JSON route the page reads and the Markdown twin at
 * /shared/<token>.md both call it, so the two cannot drift apart.
 */
export async function loadSharedScan(token: string) {
  if (!token || token.length !== 64) return null;

  // Look up by SHA-256 hash so the plaintext token is never compared
  // directly in the DB (AUDIT-004#secrets-01). The hash is stored in
  // the generated column share_token_hash (added in migration 3.1.0).
  const tokenHash = createHash("sha256").update(token).digest("hex");

  // An expired link (share_expires_at in the past) is excluded from the
  // lookup entirely, the same as a revoked one -- never even fetched, let
  // alone returned, so there's no path where an expired link's findings
  // briefly reach the response. So is a link to a scan that never finished.
  let result = await pool.query(
    `SELECT sh.id, sh.public_id, sh.url, sh.summary, sh.findings, sh.findings_count, sh.duration, sh.scanned_at, sh.response_headers, sh.notes, sh.user_id, sh.result_meta, sh.authenticated, u.name as scanned_by, u.avatar_url as scanned_by_avatar, u.role as scanned_by_role, ${SHARE_LIMITED_SQL}
   FROM scan_history sh
   JOIN users u ON sh.user_id = u.id
   WHERE ${LIVE_SHARE_LINK_SQL}`,
    [tokenHash],
  );

  // Not a per-scan snapshot token -- try the auto-updating host_badges
  // token (app/api/v3/badge/site/route.ts), so clicking through the
  // badge image always lands on the SAME latest-by-date scan the image
  // itself rendered, same fallback app/api/badge/[token]/route.ts uses.
  // Scoped to the badge owner's own scans unless they've opted into
  // hb.scope = 'global' (PATCH on that same route), in which case this
  // can resolve to a scan someone else ran. Either way it only lands on a
  // publishable scan (lib/shared/publishable-scan-sql.ts): public, and not
  // run behind a login. The owner's own later private or logged-in rescan
  // used to match as well, and was served to anyone holding the badge
  // link. hb.user_id is selected alongside so a foreign scan can still be
  // detected and have its notes, identity and typed tags redacted below --
  // is_public only ever governs whether findings are visible at all, not
  // whether the scanning user's private notes are.
  if (result.rows.length === 0) {
    result = await pool.query(
      `SELECT sh.id, sh.public_id, sh.url, sh.summary, sh.findings, sh.findings_count, sh.duration, sh.scanned_at, sh.response_headers, sh.notes, sh.user_id, sh.result_meta, sh.authenticated, u.name as scanned_by, u.avatar_url as scanned_by_avatar, u.role as scanned_by_role, hb.user_id as badge_owner_id, ${BADGE_LIMITED_SQL}
     FROM ${BADGE_SCAN_JOIN_SQL}
     JOIN users u ON sh.user_id = u.id
     WHERE ${LIVE_BADGE_SQL}
     ORDER BY sh.scanned_at DESC
     LIMIT 1`,
      [tokenHash],
    );
  }

  if (result.rows.length === 0) return null;

  const row = result.rows[0];
  const limited = row.limited !== false;
  // A 'global' badge can resolve to a scan someone other than the badge
  // owner ran. That person never consented to being identified or having
  // their private notes exposed just because a stranger's badge happened
  // to pick up their scan -- only the aggregate findings (already the
  // point of the badge) are shown for a foreign scan; notes and identity
  // are redacted the same way an anonymous share link redacts nothing
  // for the owner but this isn't the owner's link to begin with.
  const isForeignScan =
    row.badge_owner_id != null && row.user_id !== row.badge_owner_id;
  // checksRun, dangerScore, engineConfidence, incomplete and (for crawl
  // scans) crawl all live in here -- same source app/api/v3/history/[id]/route.ts
  // reads it from, kept in parity so a shared scan shows the same detail
  // an owner sees on their own history/dashboard pages. Republished by
  // name, never spread: see PUBLIC_META_KEYS.
  const meta: Record<string, unknown> = row.result_meta || {};
  const publicMeta: Record<string, unknown> = {};
  for (const key of PUBLIC_META_KEYS) {
    if (meta[key] !== undefined) publicMeta[key] = meta[key];
  }
  // `redirect` holds { requestedUrl, finalUrl } verbatim: scan
  // https://app.example.com/invite?token=SECRET, let it bounce to /login,
  // and the token is in requestedUrl. (scan_history.url keeps the requested
  // URL too since the redirect target stopped overwriting it; a foreign scan
  // here only ever matches the badge's own URL, so that column tells the
  // reader nothing the badge did not.) The owner's own share link keeps it, because
  // components/scanner/scan-result-detail.tsx renders that warning and the
  // owner saw it on their own report before choosing to share. A foreign
  // scan pulled in by a global-scope badge does not: its owner never
  // consented to a stranger's badge republishing the URL they typed, the
  // same reason their notes and identity are redacted above.
  if (!isForeignScan && meta.redirect !== undefined) {
    publicMeta.redirect = meta.redirect;
  }
  const crawl = publicCrawl(meta.crawl);
  if (crawl) publicMeta.crawl = crawl;
  // One page of a crawl says so here too, without the crawl's id: sharing one
  // page is not sharing the crawl.
  if (meta.crawlPage !== undefined) publicMeta.crawlPage = { crawlId: null };
  // The target type chip and the not-applicable list, so a report of an API
  // says why its CSP and framing findings do not count instead of silently
  // missing them. Projected as v4 sends them, never the stored objects.
  if (meta.target !== undefined) publicMeta.target = publicTarget(meta.target);
  if (meta.notApplicable !== undefined) {
    publicMeta.notApplicable = publicNotApplicable(meta.notApplicable);
  }

  // A scan's stored summary, danger score, grade and engine confidence are
  // its owner's own view: a false-positive mark rewrites all four on their
  // row (lib/scanner/recompute-scan-score.ts). That is right on their share
  // link, but a stranger's global badge would otherwise republish one
  // person's private verdicts as the site's numbers. For a foreign scan
  // they are counted again from the stored findings, which are complete,
  // the way the scan first counted them, and the way the badge image
  // counts them (lib/badge/resolve.ts).
  const findings: Vulnerability[] = Array.isArray(row.findings)
    ? row.findings
    : [];
  let summary = row.summary;
  if (isForeignScan) {
    summary = { ...countSeverities(findings), total: findings.length };
    const score = scoreFindings(findings, new Set(), scoreOptionsOf(meta));
    if (publicMeta.dangerScore !== undefined) {
      publicMeta.dangerScore = score.dangerScore;
    }
    if (publicMeta.siteGrade !== undefined) {
      publicMeta.siteGrade = score.siteGrade;
    }
    if (publicMeta.gradeRules !== undefined) {
      publicMeta.gradeRules = score.gradeRules;
    }
    if (publicMeta.engineConfidence !== undefined) {
      publicMeta.engineConfidence = score.engineConfidence;
    }
  }

  // A scan that was not graded sends no letter, like one from before grades.
  if (publicMeta.siteGrade === null) delete publicMeta.siteGrade;

  // Nobody verified this site and the token is out in public, so the reader is
  // a stranger: lib/shared/stranger-view.ts. The numbers above stay, since they
  // were counted from every finding.
  const shown = limited ? strangerFindings(findings) : findings;
  if (limited) {
    summary = { ...countSeverities(shown), total: shown.length };
    const kept = new Set<string>(STRANGER_META_KEYS);
    for (const key of Object.keys(publicMeta)) {
      if (!kept.has(key)) delete publicMeta[key];
    }
  }

  // Get user badges and any already-cached subdomain-discovery snapshot
  // for this scan's host in parallel -- independent reads. The cache
  // lookup is read-only and never triggers a new discovery job: an
  // anonymous viewer of a shared link has no session or API key to
  // authenticate POST /api/v3/scan/discover with, and it isn't their
  // scan to spend rate-limit budget on (see
  // components/scanner/subdomain-discovery.tsx's readOnly mode).
  // Tags (auto and user, see lib/tags/auto-tags.ts and
  // app/api/v3/scan/tags/route.ts) are shown on the owner's own link, same
  // as notes are. On a foreign scan only the tags derived from its findings
  // (auto, ai) are: the ones its owner typed are free text, often a client
  // name or a ticket reference, and are redacted like their notes.
  // Skip the platform-badges lookup entirely for a foreign scan -- those
  // badges (Verified, Pro, etc.) would tangentially identify the other
  // user too, and there's no reason to even run the query for a value
  // the response is about to redact anyway.
  const [badgesResult, subdomainCache, tagsResult] = await Promise.all([
    isForeignScan
      ? Promise.resolve({ rows: [] })
      : pool.query(
          `SELECT b.id, b.name, b.display_name, b.icon, b.color, b.priority
     FROM user_badges ub JOIN badges b ON ub.badge_id = b.id
     WHERE ub.user_id = $1 ORDER BY b.priority DESC`,
          [row.user_id],
        ),
    limited ? null : getCachedSubdomainSnapshot(row.url),
    // Nor any tag, typed or not, on a limited report: they can name what it
    // holds back. The same goes for the scan's note below.
    limited
      ? { rows: [] }
      : pool.query(
          `SELECT tag, source FROM scan_tags WHERE scan_id = $1 AND ($2::boolean OR source IN ('auto', 'ai')) ORDER BY source, tag`,
          [row.id, !isForeignScan],
        ),
  ]);

  return {
    // The opaque id, never the sequential primary key: anyone holding the
    // link reads this body, and the numeric id walks the table.
    publicId: row.public_id ?? null,
    url: row.url,
    scannedAt: row.scanned_at,
    duration: row.duration,
    summary,
    // Only the notes the owner published, and never on a stranger's scan.
    findings:
      isForeignScan || limited
        ? shown
        : await attachOwnerNotes(row.user_id, row.url, shown),
    responseHeaders:
      (limited
        ? strangerHeaders(row.response_headers)
        : row.response_headers) || undefined,
    notes: isForeignScan || limited ? "" : row.notes || "",
    authenticated: row.authenticated || false,
    scannedBy: isForeignScan ? "Community scan" : row.scanned_by || "Anonymous",
    scannedByAvatar: isForeignScan ? null : row.scanned_by_avatar || null,
    scannedByRole: isForeignScan ? "user" : publicRole(row.scanned_by_role),
    scannedByBadges: badgesResult.rows,
    subdomainCache,
    tags: tagsResult.rows,
    ...publicMeta,
    ...(limited ? { limited: limitedView(findings) } : {}),
  };
}
