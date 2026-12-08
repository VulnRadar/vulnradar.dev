import Link from "next/link";
import { FAILURE_PAUSE_THRESHOLD } from "@/lib/webhooks/events";
import {
  BreadcrumbStructuredData,
  TechArticleStructuredData,
} from "@/components/seo/structured-data";
import {
  APP_URL,
  APP_NAME,
  APP_REPO,
  APP_VERSION,
  API_CURRENT_VERSION,
  ENGINE_VERSION,
  SCANNING,
} from "@/lib/config/constants";
import {
  EXACT_LEGACY_CHECK_COUNT,
  EXACT_PAGE_CHECK_COUNT,
  EXACT_CHECK_COUNT,
  EXACT_CHECK_CATEGORY_COUNT,
} from "@/lib/config/check-stats.generated";
import { TOTAL_CHECKS_LABEL } from "@/lib/config/constants";
import { ArrowRight } from "lucide-react";
import type { TocItem } from "@/components/docs/docs-types";
import { DocsTocSpy } from "../docs-toc-spy";
import { CodeExampleTabs, type CodeExamples } from "./code-example-tabs";
import {
  DocsHero,
  DocsSection,
  DocsCallout,
  DocsTable,
  EndpointCard,
  EndpointTable,
  CodeBlock,
  InlineCode,
  type Endpoint,
} from "@/components/docs";
import { DocsUiPath } from "@/components/docs/docs-ui-path";
import { CONFIG_API_SUPPORTED_VERSIONS } from "@/lib/config/config-values";
import { HEALTH_MAX_AGE_SECONDS, HEALTH_RATE_LIMIT } from "@/lib/api/health";
import CLIENT_VERSIONS from "@/lib/api/client-versions.json";

const endpoints: Endpoint[] = [
  {
    id: "post-scan",
    method: "POST",
    path: "/scan",
    title: "Create a Scan",
    description:
      "Start a vulnerability scan against a target. Pass a hostname or a full URL; we auto-prepend https:// if you omit the scheme. A curated port and service sweep is opt-in via portScan. The scan runs as a background job: this call returns immediately with a scan id, and you poll GET /scan/status/{scanId} for progress and the final result.",
    requestBody: `{
  "url": "example.com",
  "portScan": true,
  "captureScreenshot": false,
  "isPublic": false,
  "scanners": ["headers", "ssl", "dns"]
}`,
    responseExample: `{
  "scanId": 12345,
  "status": "running"
}`,
    notes: [
      "url accepts a bare hostname (auto-prepended https://), a full URL with any of the 15 supported schemes, or a public IPv4 literal (probe-only mode). The full set (SUPPORTED_PROTOCOLS in lib/scanner/execute-scan.ts) is http, https, ws, wss, ftp, ftps, ssh, sftp, smtp, smtps, imap, imaps, pop3, pop3s, mongodb. The 400 body this route returns on a rejected scheme is built from that same list, so it names all fifteen.",
      "teamIds (number[], optional) shares the resulting scan with those teams at once, and teamId (number, optional) is the original single-team form of the same thing. You may only name teams you hold manage_scans in. Neither appeared here before, so the capability existed and was invisible to anyone working from this page, which is a plausible reason nothing outside the web app ever sends them.",
      "Raw IPv4: web checks (headers, ssl, tls, cookies, content, info, configuration, code, secrets, api) are skipped, because there is no hostname context for them. DNS, email, and the portScan sweep still run.",
      "portScan is a boolean. Set it to true to run a curated sweep of common ports and services (the previous per-service probes array was removed and consolidated into this single flag). Each reachable service has its banner read and is reported for version disclosure and reachability.",
      "portScan is held to the same verified-domain gate as active-probes: port scanning from shared infrastructure is abuse, so a request setting portScan against a domain you have not verified is rejected with 403 before the scan starts.",
      "scanners (advanced) accepts category names to restrict web checks: headers, ssl, tls, content, cookies, configuration, information-disclosure, dns, email, api, code, secrets-extended, vibe-code, client-side, supply-chain, host-validation, reputation, active-probes. Omit to run all 17 default categories. reputation only produces findings when the deployment has WEB_RISK_API_KEY configured. active-probes is opt-in only: it submits real requests to the target (SQLi/XSS/SSTI/command-injection/open-redirect canary payloads, spoofed-Origin CORS reflection, dangerous HTTP methods, X-Forwarded-Host injection, a live GraphQL introspection query) and never runs unless you name it explicitly, even if scanners is omitted.",
      "active-probes additionally requires the target's domain (or its parent) to be a verified domain on your account -- see POST /domains below. A request naming active-probes against an unverified domain is rejected with 403 DOMAIN_NOT_VERIFIED before the scan starts.",
      "To run only some active probes, pass a scoped token in scanners instead of the bare category: active-probes:<id>, where id is one of xss, sqli, ssti, command-injection, open-redirect, graphql, cors, http-methods, x-forwarded-host. List several to select several; the bare active-probes runs them all.",
      "isPublic (boolean, optional) decides whether the finished scan is world-readable at its share URL and whether it feeds the public host-reputation cache. Omit it and the scan inherits your account's 'scans are private by default' setting, which is what an API caller gets silently today if they never set it. A request made from a browser extension or from any other browser with an API key is the exception: omit it there and the scan is private. Pass it explicitly when the answer matters.",
      "captureScreenshot (boolean, default false) renders a screenshot of the target page. It spins up a real, metered BrowserBase session, so it is never implied and only runs when you ask for it.",
      "The port sweep is independent of the URL scheme: it runs the same way on an https:// target or a raw IPv4.",
      "SSRF protection rejects localhost and private IP targets.",
      "A scan_history row is created before scanning starts, in status pending, then running. Poll GET /scan/status/{scanId} (see below) for progress and the completed result; there is no synchronous response body with findings on this endpoint anymore.",
      "Webhooks and scan-complete emails fire when the background job finishes, not when this request returns.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Missing or invalid URL, or scanners names a category the engine does not have",
      },
      {
        code: 401,
        description: "Unauthorized (session cookie or Bearer API key required)",
      },
      {
        code: 403,
        description:
          "active-probes or portScan was requested against a domain you haven't verified (DOMAIN_NOT_VERIFIED)",
      },
      { code: 429, description: "Rate limit or daily quota exceeded" },
      { code: 500, description: "Failed to create the scan job; retry" },
    ],
  },
  {
    id: "get-scan-status",
    method: "GET",
    path: "/scan/status/{id}",
    title: "Get Scan Job Status",
    description:
      "Poll a scan job started by POST /scan or POST /scan/crawl. Returns live progress while the job runs and the full result once it completes.",
    pathParams: [
      { name: "id", type: "number", required: true, description: "Scan id" },
    ],
    responseExample: `{
  "status": "running",
  "currentCategory": "headers",
  "categoriesCompleted": 4,
  "categoriesTotal": 12,
  "elapsedMs": 1820
}`,
    notes: [
      "status is one of pending, running, completed, failed.",
      'When status is "completed", the response also includes result: { url, scannedAt, duration, findings, summary, responseHeaders, scanHistoryId, ...checksRun/other result metadata }.',
      'When status is "failed", the response also includes error: a human-readable failure reason (including "Cancelled" if you cancelled it yourself), and failureKind when the reason was recorded: cancelled, admin_cancelled, quota_refused, not_run, interrupted, stale, timeout, internal, or a target_ value (target_unreachable, target_timeout, target_tls, target_redirect_offhost, target_blocked). Branch on failureKind rather than parsing error.',
      "A scan that exceeds its time budget (300s for a single scan, 900s crawl, 1800s bulk) is force-failed by a server-side watchdog rather than left at running forever.",
      "Owner-only: returns 404 for a scan id that does not exist or belongs to another user.",
    ],
    errors: [
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Scan not found or access denied" },
    ],
  },
  {
    id: "delete-scan-status",
    method: "DELETE",
    path: "/scan/status/{id}",
    title: "Cancel a Scan Job",
    description:
      "Cancel a scan that is still pending or running. Has no effect on a scan that already finished.",
    pathParams: [
      { name: "id", type: "number", required: true, description: "Scan id" },
    ],
    responseExample: `{
  "status": "failed",
  "cancelled": true
}`,
    notes: [
      'The scan is marked failed with error: "Cancelled" immediately; it does not wait for the background job to notice.',
    ],
    errors: [
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Scan not found or access denied" },
      {
        code: 409,
        description:
          "The scan already reached a terminal state; there is nothing to cancel",
      },
    ],
  },
  {
    id: "post-scan-authenticated",
    method: "POST",
    path: "/scan/authenticated",
    title: "Authenticated Scan",
    description:
      "Scan a single page after logging in first. Credentials are supplied in this one request and are never stored: they live only in memory for the duration of the call. Unlike POST /scan, this endpoint is synchronous (no polling) and scans exactly one page; it does not crawl.",
    requestBody: `{
  "url": "https://example.com/dashboard",
  "scanners": ["headers", "cookies", "content"],
  "isPublic": false,
  "auth": {
    "method": "form",
    "loginUrl": "https://example.com/login",
    "username": "demo@example.com",
    "password": "correct-horse-battery-staple"
  }
}`,
    responseExample: `{
  "scanHistoryId": 12345,
  "url": "https://example.com/dashboard",
  "scannedAt": "2026-08-05T15:30:00.000Z",
  "duration": 2210,
  "findings": [],
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "dangerScore": 5.4,
  "engineConfidence": 91,
  "responseHeaders": { "content-type": "text/html; charset=utf-8" },
  "authReport": { "status": "authenticated", "method": "form" }
}`,
    notes: [
      "scanners (array of category names, optional) restricts the check set exactly as on POST /scan.",
      "isPublic (boolean, optional) defaults to FALSE here, unlike every other scan-creation path. An authenticated scan sees whatever a logged-in area renders, so it is private unless this request explicitly passes true: neither the account's 'scans are private by default' setting nor the normal is_public default can make it public from either direction.",
      "The response also carries dangerScore (0-10 aggregate risk, anchored to the safety tier) and engineConfidence (50-100, an integer percent), both computed over the same findings array.",
      'auth.method is "form", "header", or "cookie". Form auth opens an ephemeral, real browser session (via BrowserBase) so a JavaScript-rendered login page gets a chance to appear before the login form is located and submitted as a normal HTTP POST; header and cookie auth attach the given values directly to every request instead of logging in.',
      "teamIds (number[], optional) shares the resulting scan with those teams at once, and teamId (number, optional) is the original single-team form of the same thing. You may only name teams you hold manage_scans in. Neither appeared here before, so the capability existed and was invisible to anyone working from this page, which is a plausible reason nothing outside the web app ever sends them.",
      "Nothing under auth is ever written to a database table, a log line, or an audit record. The audit log and scan_history only record the non-secret fact that an authenticated scan ran, its method, and its outcome.",
      'authReport.status is "authenticated" on a normal run, "lost" if the authenticated session appears to have dropped partway through (e.g. a redirect back to the login page), or "failed" if login itself never succeeded, in which case authReport.reason explains why and no scan runs.',
      "If the login page turns out to be a Cloudflare challenge or a CAPTCHA, that is reported as a failed login with a reason describing the block, not silently treated like a wrong password.",
      "Runs the same detector set as an unauthenticated single-page scan: the per-category checks, the DNS/TLS/email async checks, and the page-content checks described below. This note used to say the page-content checks were not included, which was true of an older runner this route no longer calls.",
      'Gated by the "Authenticated scanning" admin setting; returns 403 if disabled on this deployment.',
    ],
    errors: [
      {
        code: 400,
        description: "Invalid request body or URL blocked for security reasons",
      },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "Authenticated scanning is disabled on this deployment, or the target is not scannable",
      },
      {
        code: 422,
        description:
          "Login failed or could not be confirmed; see authReport.reason",
      },
      { code: 429, description: "Rate limit or daily quota exceeded" },
      {
        code: 502,
        description:
          "Login succeeded but the target could not be reached afterward",
      },
    ],
  },
  {
    id: "post-scan-bulk",
    method: "POST",
    path: "/scan/bulk",
    title: "Bulk Scan",
    description:
      "Submit multiple URLs in one request, up to your plan's URLs-per-bulk-request limit (5/10/25/100 for free/core/pro/elite). Returns immediately with one queued scan id per accepted URL; poll /scan/status/{id} for each. Each URL counts as one dailyScans quota unit, consumed when its scan is queued, regardless of auth method.",
    requestBody: `{
  "urls": [
    "https://example.com",
    "https://example.org",
    "https://example.net"
  ]
}`,
    responseExample: `{
  "total": 3,
  "queued": 2,
  "failed": 1,
  "skipped": 0,
  "results": [
    { "url": "https://example.com/", "success": true, "scanId": 1001, "status": "queued" },
    { "url": "https://example.org/", "success": true, "scanId": 1002, "status": "queued" },
    { "url": "https://example.net/", "success": false, "error": "Could not reach https://example.net/." }
  ]
}`,
    notes: [
      "Max 100 URLs per request as an absolute server ceiling (CONFIG_MAX_URLS_BULK); your plan's own bulkScanUrls limit is usually lower and applies first.",
      "Returns as soon as every URL is queued, not when the scans finish. Each result carries a scanId to poll on /scan/status/{id}; the batch drains one scan at a time under CONFIG_BULK_SCAN_TIMEOUT_SECONDS.",
      "URLs beyond your remaining daily quota are reported in results with success: false rather than being scanned.",
      "teamIds (number[], optional) shares every scan in the batch with those teams at once, and teamId (number, optional) is the original single-team form. You may only name teams you hold manage_scans in.",
    ],
    errors: [
      { code: 400, description: "Missing or invalid urls array" },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "Bulk scanning is disabled on this deployment, the API key is missing scan:write, or terms acceptance is pending",
      },
      { code: 429, description: "Rate limit or daily quota" },
    ],
  },
  {
    id: "post-scan-verify",
    method: "POST",
    path: "/scan/verify",
    title: "AI-Verify a Scan's Findings",
    description:
      "Re-run every finding on a scan you own through AI verification and persist the result: each finding gets aiVerdict (confirmed, possible_fp, or uncertain), aiConfidence, and aiReason written back onto the scan, so a later GET /scan/status/{scanId} or GET /history/{id} shows them in place.",
    requestBody: `{
  "scanHistoryId": 12345
}`,
    responseExample: `{
  "success": true,
  "findings": [
    {
      "id": "hsts-missing",
      "title": "HSTS Header Missing",
      "aiVerdict": "confirmed",
      "aiConfidence": 92,
      "aiReason": "No Strict-Transport-Security header on any response checked."
    }
  ]
}`,
    notes: [
      "Owner-only: scanHistoryId must belong to the caller (session user or the API key's account).",
      "Shares its per-account rate limit with POST /scan/verify-batch, the next card.",
      "Bounded by the account's AI token quota per plan; a BYOK account (its own AI provider key configured) bypasses that cap entirely.",
    ],
    errors: [
      { code: 400, description: "Missing or non-numeric scanHistoryId" },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "AI disabled in your settings, or the API key is missing scan:write",
      },
      { code: 404, description: "Scan not found or access denied" },
      {
        code: 429,
        description: "AI verification rate limit or AI token quota exceeded",
      },
    ],
  },
  {
    id: "post-scan-verify-batch",
    method: "POST",
    path: "/scan/verify-batch",
    title: "AI-Verify a Findings Array",
    description:
      "Run AI verification over a findings array you supply, without it having to belong to a stored scan. Same per-finding pipeline as POST /scan/verify; the difference is where the findings come from and that nothing is written back to a scan. Use this to verify results you already hold client-side, or findings from a scan you have exported.",
    requestBody: `{
  "url": "https://example.com",
  "findings": [
    {
      "id": "hsts-missing",
      "title": "HSTS Header Missing",
      "severity": "medium",
      "category": "headers",
      "description": "HTTP Strict Transport Security header is not set."
    }
  ]
}`,
    responseExample: `{
  "findings": [
    {
      "id": "hsts-missing",
      "title": "HSTS Header Missing",
      "severity": "medium",
      "category": "headers",
      "description": "HTTP Strict Transport Security header is not set.",
      "aiVerdict": "confirmed",
      "aiConfidence": 92,
      "aiReason": "No Strict-Transport-Security header on any response checked."
    }
  ],
  "ai": {
    "configured": true,
    "verdicts": 1,
    "attempted": 1
  }
}`,
    notes: [
      "url and findings[] are both required. The response is the same array, enriched in place with aiVerdict, aiConfidence and aiReason. Nothing is persisted.",
      "ai says whether the pass ran, in the shape POST /scan/verify returns: configured is false when no AI endpoint is set up, verdicts counts the findings that came back with a verdict, and attempted counts the findings there were to judge (a skipped element, described below, is not counted). rateLimited is true when the AI provider rate-limited the pass, and budgetExhausted is true when your AI allowance ran out partway: the pass stopped at the first finding it could not pay for, and that finding and the ones after it carry no verdict.",
      "A finding element may have any id, including a number, an empty string or none at all, and may be null. A null element, and one whose id, title, category, severity, evidence or evidenceExcerpts cannot be converted to text, is skipped: it is not priced or sent to the AI, and comes back as it was sent, with no verdict, while the rest of the array is verified.",
      "Shares one rate-limit bucket with POST /scan/verify (RATE_LIMITS.aiVerify, keyed per account), so hitting both routes does not double your effective AI-verification quota.",
      "findings[] is hard-capped by the AI_VERIFY_BATCH_MAX_FINDINGS admin setting, which ships at 50. Unlike /scan/verify, which only ever processes findings already stored on one of your own scans, this route accepts an arbitrary array, so the cap is what stops one request forcing unbounded AI spend. Over the cap is a 400 naming the limit.",
      "Bounded by the account's AI token quota per plan; a BYOK account (its own AI provider key configured) bypasses that cap entirely.",
      "Bearer callers need scan:write, not scan:read: this is treated as part of the active scanning workflow it enriches.",
      "Long-running. maxDuration is 1140 seconds, so set a generous client timeout for a large array.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Unparseable body, missing url or findings[], a url that is not an http or https address, or more findings than AI_VERIFY_BATCH_MAX_FINDINGS",
      },
      { code: 401, description: "Unauthorized, or invalid API key" },
      {
        code: 403,
        description:
          "AI disabled in your settings, or the API key is missing scan:write",
      },
      {
        code: 429,
        description:
          "AI verification rate limit, an AI token quota that cannot cover the first finding, or an allowance that ran out before any finding was verified. A pass the allowance stopped partway is a 200 with ai.budgetExhausted.",
      },
    ],
  },
  {
    id: "post-history-summary",
    method: "POST",
    path: "/history/{id}/summary",
    title: "Generate an AI Scan Summary",
    description:
      "Generate a short plain-English summary of a completed scan you own and persist it onto the scan's result_meta.aiSummary. A plain call returns the cached summary (no AI call, no rate-limit cost) once one already exists; pass ?regenerate=true to force a fresh one.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Scan (scan_history) id",
      },
    ],
    queryParams: [
      {
        name: "regenerate",
        type: "boolean",
        description: "Force a fresh AI call and overwrite the cached summary",
        default: "false",
      },
    ],
    responseExample: `{
  "success": true,
  "summary": "This scan of example.com found 4 issues, none critical. The most notable is a missing HSTS header, which leaves the first request on a network exposed to downgrade attacks.",
  "cached": true
}`,
    notes: [
      "Owner-only: {id} must belong to the caller (session user or the API key's account).",
      "Unmetered against the AI token quota (summaries are free/unmetered), but still rate-limited per account.",
    ],
    errors: [
      { code: 400, description: "Invalid scan id" },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "AI disabled in your settings, or the API key is missing scan:write",
      },
      { code: 404, description: "Scan not found or access denied" },
      { code: 429, description: "AI summary rate limit exceeded" },
      {
        code: 502,
        description: "AI provider unavailable or returned nothing usable",
      },
    ],
  },
  {
    id: "post-scan-crawl",
    method: "POST",
    path: "/scan/crawl",
    title: "Deep Crawl Scan",
    description:
      "Crawl the target and scan each discovered page. Either provide a pre-selected URL list or let the crawler discover links. The page cap depends on your plan. Like POST /scan, this runs as a background job: the call returns immediately with a scan id, and you poll GET /scan/status/{scanId} for progress and the final aggregate result.",
    requestBody: `{
  "url": "https://example.com",
  "urls": ["https://example.com/about", "https://example.com/contact"],
  "scanners": ["headers", "ssl", "content"],
  "captureScreenshot": false,
  "portScan": false,
  "isPublic": false
}`,
    responseExample: `{
  "scanId": 12346,
  "status": "running"
}`,
    notes: [
      "Page cap per crawl is set by your plan: Free 25, Core 50, Pro 100, Elite 250 (lib/billing/crawl-page-limits.ts). A self-hosted instance with billing disabled is uncapped. Each page scanned counts as one scan against your daily limit.",
      "scanners, captureScreenshot and portScan work exactly as they do on POST /scan, including portScan's verified-domain gate. captureScreenshot and portScan apply to the main URL / main host only, not once per crawled page.",
      "isPublic behaves as on POST /scan for a logged-out crawl: omit it and the account default decides. An AUTHENTICATED crawl (one carrying an auth block) is the exception, and is private unless this request sets isPublic: true. It sees whatever a logged-in area renders, so neither the account default nor the normal is_public default is allowed to make it public.",
      "auth (object, optional) turns this into an authenticated crawl. It takes the same block, the same admin toggle, and the same limits as POST /scan/authenticated: the session is established once and threaded through every page fetch. Nothing under auth is stored or logged.",
      "All pages must share the entry URL's hostname (same-origin).",
      "Each scanned page counts as one daily quota unit, for session auth and Bearer auth alike. A 25-page crawl spends 25 units. Discovery itself is free: only pages that are actually scanned are charged, so a crawl that stops early because the cap was reached charges only for what it got through.",
      "Poll GET /scan/status/{scanId}: the completed result's result.crawl field carries { pagesDiscovered, pagesScanned, pagesSkipped, pagesUnreachable, pages: [...] } alongside the aggregate findings and summary. pagesScanned and pages cover only the pages that were actually read. pagesUnreachable lists { url, reason } for pages that were found but could not be read (the fetch failed, or the site answered with a bot challenge): they are not saved as scans of their own and carry no findings because nothing was checked. pagesSkipped counts pages that were found and never attempted. pagesScanned, the length of pagesUnreachable and pagesSkipped add up to pagesDiscovered, and rows saved before pagesUnreachable existed lack that field.",
      "A crawl that runs short of its time budget or your daily limit stops taking new pages and still completes with the pages it has. It says so by adding crawl-time-limit or crawl-quota-limit to result.incomplete, and pages it never started are neither scanned nor charged.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Missing or invalid URL, or scanners names a category the engine does not have",
      },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "active-probes, portScan or a form-login auth block was requested against a domain you haven't verified (DOMAIN_NOT_VERIFIED)",
      },
      { code: 429, description: "Rate limit or daily quota" },
    ],
  },
  {
    id: "post-scan-crawl-discover",
    method: "POST",
    path: "/scan/crawl/discover",
    title: "Discover URLs",
    description:
      "Discover links from a target without scanning them. Useful for previewing what a crawl would cover.",
    requestBody: `{
  "url": "https://example.com"
}`,
    responseExample: `{
  "urls": [
    "https://example.com",
    "https://example.com/about",
    "https://example.com/contact",
    "https://example.com/blog"
  ]
}`,
    notes: [
      "Capped by the CRAWL_DISCOVER_MAX_PAGES admin setting, which ships at 500. Discovery is not plan-aware: every plan discovers up to the same number.",
      "The response body is exactly { urls }. There is no total field; read urls.length. An earlier version of this example showed one.",
      "Rate limited at the scan cap (100 requests / 60 min by default, RATE_LIMIT_SCAN_REQUESTS + RATE_LIMIT_SCAN_WINDOW_MINUTES) but keyed per USER, not per IP, and in its own bucket (crawl-discover:{userId}) separate from POST /scan's. Rotating source IPs does not reset it; discovery calls do not consume the scan endpoint's allowance either.",
      "Does NOT consume a daily scan quota unit. Discovery only reads pages, it does not scan them. This card previously claimed it counted as one.",
      "Same-origin only: sitemap URLs plus a depth-bounded link crawl, all pinned to the entry hostname, so no subdomain or cross-host URL can enter the list.",
      "Only http and https URLs are accepted here (unlike POST /scan, which takes the wider protocol set).",
    ],
    errors: [
      {
        code: 400,
        description:
          "Missing URL, URL over MAX_URL_LENGTH, unparseable URL, or a non-http(s) scheme",
      },
      { code: 401, description: "Unauthorized, or invalid/revoked API key" },
      {
        code: 403,
        description:
          "API key missing the scan:write scope, or terms acceptance pending",
      },
      { code: 429, description: "Rate limit" },
    ],
  },
  {
    id: "post-scan-discover",
    method: "POST",
    path: "/scan/discover",
    title: "Discover Subdomains",
    description:
      "Enumerate subdomains for a domain. Aggregates nine passive sources (crt.sh, HackerTarget, Subdomain.Center, RapidDNS, AlienVault OTX, Anubis, CertSpotter, urlscan.io, and the Wayback Machine) plus prefix DNS brute-force.",
    requestBody: `{
  "url": "https://example.com",
  "forceRefresh": false,
  "requestId": "a3f9c1e2-7b04-4d8a-9c31-5e6f0b2a8d47"
}`,
    responseExample: `{
  "domain": "example.com",
  "total": 3,
  "reachable": 2,
  "subdomains": [
    {
      "subdomain": "www.example.com",
      "url": "https://www.example.com",
      "reachable": true,
      "statusCode": 200,
      "sources": ["crt.sh", "certspotter"]
    },
    {
      "subdomain": "api.example.com",
      "url": "https://api.example.com",
      "reachable": true,
      "statusCode": 403,
      "sources": ["rapiddns"]
    },
    {
      "subdomain": "staging.example.com",
      "url": "https://staging.example.com",
      "reachable": false,
      "sources": ["brute-force"]
    }
  ],
  "sources": { "crt.sh": 2, "rapiddns": 1, "brute-force": 1 },
  "cached": false
}`,
    notes: [
      "forceRefresh: true bypasses the subdomain_cache table.",
      "Results are cached per domain for CONFIG_SUBDOMAIN_CACHE_TTL_HOURS, which defaults to 4 hours and is admin-configurable. A cached response carries cached: true with cachedAt and expiresAt; a fresh one carries a sources tally instead.",
      "requestId (string, optional) is a caller-generated id for THIS request. Supply one and you can poll GET /scan/discover/progress/{requestId} while this POST is still in flight to watch which of the passive sources it is working through. Omit it and there is nothing to poll: the progress endpoint has no other way to find the run. This call still blocks until discovery finishes either way.",
    ],
    errors: [
      { code: 400, description: "Missing or invalid URL, or unparseable body" },
      { code: 401, description: "Unauthorized" },
      { code: 429, description: "Rate limit" },
    ],
  },
  {
    id: "get-scan-discover-progress",
    method: "GET",
    path: "/scan/discover/progress/{requestId}",
    title: "Discovery Progress",
    description:
      "Read-only peek at an in-flight POST /scan/discover, for the requestId that call was given. Poll it while the POST is still open to show real progress instead of a spinner. It never changes the POST's behaviour, and the POST's own response stays the source of truth for the result.",
    pathParams: [
      {
        name: "requestId",
        type: "string",
        required: true,
        description:
          "The same requestId you passed in the POST /scan/discover body",
      },
    ],
    responseExample: `{
  "stage": "dns_resolution",
  "stageIndex": 2,
  "stagesTotal": 4
}`,
    notes: [
      'stage runs querying_sources -> brute_force -> dns_resolution -> reachability, then "done". Before the run reaches this process it reads "queued".',
      'stagesTotal is 4 (DISCOVERY_STAGES in lib/scanner/discovery-progress.ts). stageIndex is that stage\'s 0-based position, and 4 once stage is "done", so stageIndex / stagesTotal is a usable progress fraction.',
      'An unknown requestId returns stage: "queued", stageIndex 0 rather than a 404, so a poll that starts before the POST registers looks the same as one with a typo in the id.',
      "Progress lives in process memory and is dropped 2 minutes after the last update. It is not shared between instances, so behind a load balancer a poll can land on a server that never saw the POST.",
      "Requires scan:read on the Bearer path (session auth also works).",
    ],
    errors: [
      { code: 401, description: "Unauthorized" },
      { code: 403, description: "API key missing the scan:read scope" },
    ],
  },
  {
    id: "get-history",
    method: "GET",
    path: "/history",
    title: "List Scan History",
    description:
      "The authenticated user's own scans, most recent first, 100 per page by default. Retention is a per-plan admin setting and ships as unlimited on every plan, so by default nothing is aged out. GitHub repo scans are excluded from this list.",
    queryParams: [
      {
        name: "limit",
        type: "number",
        description:
          "Rows to return. Clamped to maxLimit rather than rejected if you ask for more.",
        default: "100 (the deployment's maxLimit)",
      },
      {
        name: "offset",
        type: "number",
        description: "Rows to skip. This is how you reach page 2.",
        default: "0",
      },
      {
        name: "q",
        type: "string",
        description:
          "Case-insensitive substring of the scanned URL. Matched in SQL across your whole retention window, not just this page. % and _ are literal characters, not wildcards. Also accepted as search.",
        default: "none",
      },
      {
        name: "tag",
        type: "string",
        description:
          "Exact tag, matched against your own tags on each scan. Combines with q as AND.",
        default: "none",
      },
    ],
    responseExample: `{
  "scans": [
    {
      "id": "4f3a91c07b2d4e6a8c15d0e2b7a93f68",
      "url": "https://example.com",
      "summary": { "critical": 0, "high": 1, "medium": 2, "low": 3, "info": 1, "total": 7 },
      "findings_count": 7,
      "duration": 1423,
      "scanned_at": "2026-03-10T15:30:00.000Z",
      "source": "api",
      "status": "completed",
      "tags": ["production", "weekly-scan"]
    }
  ],
  "total": 143,
  "matched": 143,
  "q": null,
  "tag": null,
  "limit": 100,
  "offset": 0,
  "maxLimit": 100,
  "truncated": true
}`,
    notes: [
      "id is an opaque, non-enumerable string. Treat it as a token, not a number: /history/{id} also accepts the legacy integer id, but this list only ever returns the opaque form.",
      "total is every scan on the account inside retention, not the length of this page. truncated means there are rows AFTER this page: walk them with ?offset=100, ?offset=200 and so on until it goes false. Before pagination existed this endpoint reported truncated: true and gave you no way to act on it.",
      "matched is how many rows q and tag select, and is what truncated and your paging are measured against. With neither filter set it equals total. total stays the unfiltered account count on purpose, so a client can show both without a search making the account look smaller than it is.",
      "limit is the page size actually applied to your request, and maxLimit is the largest this deployment will serve. A self-hosted instance may have raised or lowered maxLimit, so read it rather than assuming 100.",
      "status distinguishes a finished scan from one still pending or running, or one that failed. A pending row carries an empty summary and findings_count 0, which is not the same thing as a clean result.",
      "This list is your own scans only. There is no team clause on the query. For a teammate's scans use GET /api/v3/teams/member-scans?teamId=&userId=, and for a single scan a teammate owns use GET /history/{id}, which does honour team access.",
      "Use /history/{id} for full details (findings, response headers).",
    ],
    errors: [
      { code: 401, description: "Unauthorized, or invalid/revoked API key" },
      {
        code: 403,
        description:
          "API key is missing the scan:read scope, or the account has not accepted the current Terms",
      },
      { code: 429, description: "API key daily limit reached" },
    ],
  },
  {
    id: "get-history-id",
    method: "GET",
    path: "/history/{id}",
    title: "Get Scan Details",
    description:
      "Return full scan details: findings, response headers, scan metadata. Owner or same-team member can view.",
    pathParams: [
      {
        name: "id",
        type: "string",
        required: true,
        description:
          "The opaque scan id returned by GET /history. The legacy integer id is still accepted.",
      },
    ],
    responseExample: `{
  "url": "https://example.com",
  "scannedAt": "2026-03-10T15:30:00.000Z",
  "duration": 1423,
  "summary": { "critical": 0, "high": 1, "medium": 2, "low": 3, "info": 1, "total": 7 },
  "findings": [
    { /* full Vulnerability object, see /scan response */ }
  ],
  "responseHeaders": {
    "content-type": "text/html; charset=utf-8",
    "server": "nginx/1.18.0"
  }
}`,
    errors: [
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Scan not found or access denied" },
    ],
  },
  {
    id: "delete-history",
    method: "DELETE",
    path: "/history",
    title: "Delete All Scan History",
    description:
      "Permanently delete the authenticated user's scans and tags. Cannot be undone. GitHub repo scans are not touched: delete those individually.",
    responseExample: `{
  "message": "Resource deleted successfully"
}`,
    notes: [
      "The response carries no success flag and no count. A 200 is the confirmation.",
      "With a Bearer token this needs the scan:delete scope, which new keys do NOT get by default. Grant it in Profile -> Developer -> API Keys.",
    ],
    errors: [
      { code: 401, description: "Unauthorized, or invalid/revoked API key" },
      {
        code: 403,
        description:
          "API key is missing the scan:delete scope, or the account has not accepted the current Terms",
      },
      { code: 429, description: "API key daily limit reached" },
    ],
  },
  {
    id: "get-history-id-report",
    method: "GET",
    path: "/history/{id}/report?format={format}",
    title: "Export a Scan Report",
    description:
      "Generate a report over a completed scan, server-side, in the format you ask for. These are the same generators the UI runs in the browser, exposed here so CI can pull a SARIF file for GitHub code scanning, or a PDF or Markdown report, without driving a browser. See /docs/reports for what each format contains.",
    pathParams: [
      {
        name: "id",
        type: "string",
        required: true,
        description:
          "The opaque scan id from GET /history. The legacy integer id is still accepted.",
      },
    ],
    queryParams: [
      {
        name: "format",
        type: "string",
        description:
          "json | sarif | pdf | md (alias: markdown) | compliance | csv. Anything else is a 400 naming the valid set.",
        default: "json",
      },
      {
        name: "includeSuppressed",
        type: "boolean",
        description:
          "Include findings you marked a false positive. Off by default, matching the dashboard.",
        default: "false",
      },
      {
        name: "applyTriage",
        type: "boolean",
        description:
          "Mark accepted-risk and won't-fix findings as SARIF suppressions, which Code Scanning reads as dismissed. Off by default: it changes what a CI gate counts.",
        default: "false",
      },
    ],
    responseExample: `# Response is the report file itself, not a JSON envelope.
# Content-Type and Content-Disposition are set per format:

format=sarif      -> application/sarif+json      vulnradar-example.com.sarif
format=md         -> text/markdown; charset=utf-8 vulnradar-example.com.md
format=compliance -> text/markdown; charset=utf-8 vulnradar-example.com-compliance.md
format=pdf        -> application/pdf             vulnradar-example.com.pdf
format=csv        -> text/csv; charset=utf-8     vulnradar-example.com.csv
format=json       -> application/json            vulnradar-example.com.json`,
    notes: [
      "Same auth and access model as GET /history/{id}: a Bearer key with scan:read, or a session cookie. Owner, or a team member with read access to the scan.",
      "Every response carries Content-Disposition: attachment with a filename derived from the scanned host, so a browser or curl -O writes a sensibly named file.",
      "The owner's export has cross-rescan remediation status attached to each finding. A team-read viewer gets the stored findings as-is, because remediation state is private to the owner.",
      "summary is recomputed from the findings actually in the response, not read from storage, so an export can never print a different count than the list under it.",
      "compliance is the PCI DSS / SOC 2 / ISO 27001 / OWASP ASVS / HIPAA / GDPR crosswalk, as Markdown.",
      "A scan the caller cannot read returns 404, not 403, so this endpoint cannot be used to probe which scan ids exist.",
      "Both auth paths are throttled. A Bearer call spends one of the key's daily requests; a session call spends from a separate per-user report-export bucket, because every format is generated synchronously over the whole findings array. Either can answer 429.",
      "format=pdf is behind the FEATURE_PDF_REPORTS admin setting and returns 403 when an operator has turned it off. The check runs before the scan lookup, so a disabled format costs nothing.",
    ],
    errors: [
      {
        code: 400,
        description: "Unsupported format (the body names the valid set)",
      },
      { code: 401, description: "Unauthorized, or invalid/revoked API key" },
      {
        code: 403,
        description:
          "API key is missing the scan:read scope, terms acceptance is pending, or format=pdf with PDF reports disabled on this deployment",
      },
      { code: 404, description: "Scan not found, or no read access" },
      {
        code: 429,
        description:
          "API key daily limit reached, or too many session-authenticated exports",
      },
    ],
  },
  {
    id: "get-scan-reputation",
    method: "GET",
    path: "/scan/reputation?host={host}",
    title: "Host Reputation Lookup",
    description:
      "Look up the cached reputation of a host from public scans, without scanning it. This is what the browser extension calls to badge the site you are on. A lightweight read, not a scan trigger.",
    queryParams: [
      {
        name: "host",
        type: "string",
        required: true,
        description: "Hostname to look up. Normalized server-side.",
      },
      {
        name: "url",
        type: "string",
        description:
          "The exact page you are asking about, when you have it. Prefers an exact-page match over the host-level fallback.",
      },
    ],
    responseExample: `{
  "known": true,
  "host": "example.com",
  "dangerScore": 5.4,
  "verdict": "caution",
  "severityCounts": { "critical": 0, "high": 1, "medium": 3, "low": 2, "info": 4 },
  "lastScannedAt": "2026-08-05T15:30:00.000Z",
  "scanId": 12345,
  "matchType": "exact",
  "scannedUrl": "https://example.com/pricing"
}`,
    notes: [
      "known: false means no public scan covers this host yet. Every other field is null in that case, including matchType.",
      'verdict is the canonical safe | caution | unsafe tier. Read it directly rather than re-deriving a tier from severityCounts: a naive "any high means unsafe" rule cannot tell an exploitable high from a hardening one like a missing HSTS header, so it flags hosts the scorer considers safe.',
      'matchType is "exact" when the result comes from a scan of the precise url you passed, and "host" when it is the host-level fallback: a scan of a DIFFERENT page on the same host. Pass url whenever you have it, because a scan of one page on a host like github.com is not the reputation of every other page on it.',
      'scannedUrl is only ever set for an "exact" match, where it just echoes back the url you supplied. It is null for a "host" match on purpose: returning someone else\'s scanned URL verbatim would leak whatever that URL contained, for instance a token in a password-reset link.',
      "Built only from PUBLIC scans. A scan created with isPublic: false never feeds this cache.",
      "Rate limited at the general API cap (100 requests / 60 min by default) keyed per user, not the heavier scan cap.",
      "Bearer callers need scan:read.",
    ],
    errors: [
      { code: 400, description: "Missing or unparseable host parameter" },
      { code: 401, description: "Unauthorized, or invalid/revoked API key" },
      {
        code: 403,
        description:
          "API key missing the scan:read scope, or terms acceptance pending",
      },
      { code: 429, description: "Rate limit" },
    ],
  },
  {
    id: "delete-history-id",
    method: "DELETE",
    path: "/history/{id}",
    title: "Delete a Single Scan",
    description:
      "Permanently delete a single scan. Needs write access: the owner, or a teammate whose team role carries manage_scans on a scan shared with that team.",
    pathParams: [
      {
        name: "id",
        type: "string",
        required: true,
        description:
          "The scan's opaque id, as returned by GET /history. A legacy numeric id still resolves.",
      },
    ],
    responseExample: `{
  "success": true
}`,
    errors: [
      { code: 401, description: "Unauthorized" },
      { code: 403, description: "Forbidden: no write access to this scan" },
      { code: 404, description: "Scan not found" },
    ],
  },
  {
    id: "patch-history-id",
    method: "PATCH",
    path: "/history/{id}",
    title: "Update a Scan's Notes, Visibility, or Teams",
    description:
      "Edit one past scan. Send only the fields you want to change; an absent field is left alone, and a body with none of them is a 400. This card used to document notes alone, which is why isPublic and team sharing looked like UI-only actions.",
    pathParams: [
      {
        name: "id",
        type: "string",
        required: true,
        description: "Scan public id (the legacy numeric id also works)",
      },
    ],
    requestBody: `{
  "notes": "Investigating HSTS issue with infra team",
  "isPublic": false,
  "teamIds": [7, 9]
}`,
    responseExample: `{
  "notes": "Investigating HSTS issue with infra team",
  "isPublic": false,
  "teamId": 7,
  "teamIds": [7, 9]
}`,
    notes: [
      "The response is flat. There is no { success: true } wrapper, and this card previously claimed there was.",
      "teamIds is a full REPLACEMENT set, not a list of teams to add. Send [] to unshare the scan entirely. Because omitting a team is how you remove it, every id in the array and every id being dropped is permission-checked, so you cannot drop a team you do not manage by leaving it out.",
      "teamId (a single number, or null) is still accepted for clients written before multi-team sharing and means the same as a one- or zero-element teamIds. It also comes back in the response as the primary team, which is simply the first entry of teamIds.",
      "teamIds is reported whether or not this request changed it, so an absent field in your request never leaves you guessing whether it means 'unchanged' or 'shared with nobody'.",
      "notes is truncated at 2000 characters rather than rejected.",
      "Setting isPublic to false revokes the existing share link, and also drops the scan from the public /host page if it was that host's current source.",
      "Notes and visibility need write access, which a team member with a write role has. Changing the team set is owner-only: sharing is an ownership decision, not a collaboration one.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Nothing to update, a non-string notes, a non-boolean isPublic, or a teamIds entry you cannot share into",
      },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "Read access but not write access, or not the owner when changing teamIds",
      },
      { code: 404, description: "Scan not found, or no access to it at all" },
    ],
  },
  {
    id: "post-browser-sessions",
    method: "POST",
    path: "/browser/sessions",
    title: "Start a Browser Session",
    description:
      "Open an ephemeral BrowserBase session so the user can view the scanned site from a remote, sandboxed browser. Sessions are time-limited and end automatically when the popup closes. Only enabled when BROWSERBASE_API_KEY + BROWSERBASE_PROJECT_ID are configured on the server.",
    requestBody: `{
  "url": "https://example.com",
  "ttlSeconds": 360,
  "viewport": { "width": 1920, "height": 1080 }
}`,
    responseExample: `{
  "session": {
    "id": "01HXY...",
    "status": "RUNNING",
    "url": "https://example.com",
    "debuggerUrl": "https://www.browserbase.com/devtools/inspector.html?wss=connect.browserbase.com%2Fdebug%2F...",
    "debuggerFullscreenUrl": "https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=connect.browserbase.com%2Fdebug%2F...",
    "connectUrl": "wss://connect.browserbase.com/debug/...",
    "liveViewerUrl": "https://www.browserbase.com/devtools-fullscreen/inspector.html?wss=...&navbar=false",
    "expiresAt": "2026-06-26T18:25:55.722+00:00"
  },
  "expiresInSeconds": 360
}`,
    notes: [
      "ttlSeconds is clamped to Math.max(30, Math.min(requested, BROWSERBASE_MAX_TTL_SECONDS)): a 30 second floor and a ceiling that ships at 360 (6 minutes), admin-configurable. Omit it and you get BROWSERBASE_DEFAULT_TTL_SECONDS, which also ships at 360. Both were previously documented as 300, and the floor was not documented at all.",
      "ttl is accepted as a legacy alias for ttlSeconds. ttlSeconds wins if both are present.",
      "viewport ({ width, height }) sets the remote browser's resolution and defaults to 1920x1080. BrowserBase's own default is much larger, which makes everything look tiny inside the embedded viewer, so leave this alone unless you are rendering somewhere other than the popup.",
      "expiresInSeconds echoes back the clamped TTL that was actually applied, not what you asked for. Read it rather than assuming your ttlSeconds was honoured.",
      "Open the returned session.id at /browser/{id}?expiresIn={expiresInSeconds} to view in the popup. The iframe src is session.liveViewerUrl (debuggerFullscreenUrl + &navbar=false).",
      "Under the hood: we POST /v1/sessions to BrowserBase (with projectId + timeout + browserSettings, no startUrl), then open a CDP WebSocket (Node 22 built-in, to the create response's connectUrl) to send Page.navigate to the target URL, then GET /v1/sessions/{id}/debug for the iframe-embed URL. Best-effort: if CDP fails the browser stays on about:blank.",
      "BrowserBase does NOT accept a `?goto=` parameter: navigation must go through CDP. See https://docs.browserbase.com/platform/browser/observability/session-live-view for the embed pattern.",
      "Server-only: the BrowserBase API key is never sent to the client.",
      "The two 503s mean opposite things and a client must branch on the message. 'not configured' is permanent for this deployment, so retrying never helps; 'capacity is full' is transient, so retrying in a moment does. This card used to list only one 503.",
      "The 402 is the only one in the whole API. It fires when the plan's monthly BrowserBase minute allowance is spent, and no amount of retrying clears it before the next billing period.",
    ],
    errors: [
      {
        code: 400,
        description:
          "url is neither a public http(s) URL nor a public IPv4, or it failed the SSRF target check",
      },
      { code: 401, description: "Unauthorized" },
      {
        code: 402,
        description:
          "The plan's monthly BrowserBase minute quota is exhausted (permanent until the quota resets)",
      },
      {
        code: 429,
        description:
          "Per-user session-creation rate limit (20 / 60 min by default)",
      },
      {
        code: 500,
        description:
          "The session started but its ownership row could not be written, so it was torn back down",
      },
      {
        code: 502,
        description: "BrowserBase returned a session with no id",
      },
      {
        // Two distinct meanings share this status, so they share one row:
        // EndpointCard keys its error list by code and a second 503 entry
        // would collide. Branch on the message, not the status.
        code: 503,
        description:
          "Two meanings, distinguished by the message. 'BrowserBase is not configured on this server' is permanent for this deployment: do not retry. 'Live-browser capacity is full right now' is transient: retry in a moment.",
      },
    ],
  },
  {
    id: "get-browser-sessions",
    method: "GET",
    path: "/browser/sessions?id={id}",
    title: "Read Browser Session",
    description:
      "Fetch the latest BrowserBase session metadata (status, current URL, viewer URL). Used by the popup page to refresh after the user reconnects.",
    queryParams: [
      {
        name: "id",
        type: "string",
        required: true,
        description: "BrowserBase session id",
      },
    ],
    responseExample: `{
  "session": {
    "id": "bb_session_abc123",
    "status": "RUNNING",
    "url": "https://example.com/login",
    "liveViewerUrl": "https://app.browserbase.com/..."
  }
}`,
    notes: [
      "Ownership is enforced against the browser_sessions row: another user's session id is a 403, not a 404.",
    ],
    errors: [
      { code: 400, description: "Missing session id" },
      { code: 401, description: "Unauthorized" },
      { code: 403, description: "That session belongs to another user" },
      {
        code: 502,
        description:
          "Stated as 502 for convenience, but a BrowserBase failure is forwarded with ITS OWN status, which may be 401, 404, 429 or 500. Read the status from the response rather than assuming this one.",
      },
      {
        code: 503,
        description: "BrowserBase is not configured on this server",
      },
    ],
  },
  {
    id: "get-browser-sessions-logs",
    method: "GET",
    path: "/browser/sessions/logs?id={id}",
    title: "Browser Session Network Log",
    description:
      "The requests a browser session has made, for the network panel on the session viewer. Live CDP capture is the primary source; a session that has just ended falls back to BrowserBase's own post-session log, which is why the same call works during and shortly after a session.",
    queryParams: [
      {
        name: "id",
        type: "string",
        required: true,
        description: "The session id returned by POST /browser/sessions",
      },
    ],
    responseExample: `{
  "requests": [
    {
      "requestId": "1000012.5",
      "url": "https://example.com/api/me",
      "method": "GET",
      "host": "example.com",
      "path": "/api/me",
      "status": 200,
      "mimeType": "application/json",
      "timestamp": 1757942400123
    }
  ]
}`,
    notes: [
      "This endpoint existed and was documented nowhere, while its three siblings were. It is the one named in the repo's own STYLE.md alongside them.",
      "requests is empty rather than an error while a session is still warming up: the live capture simply has nothing yet.",
      "failed: true appears instead of a status when the request never completed.",
      "Ownership fails CLOSED, unlike the other session endpoints' best-effort ownership row. This streams live traffic (hosts, paths and query strings), so a session whose ownership row is missing or unreadable is refused rather than served: losing the network panel is the right trade against serving somebody else's browsing.",
    ],
    errors: [
      { code: 400, description: "Missing session id" },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "That session belongs to another user, or its ownership could not be established",
      },
      {
        code: 503,
        description: "BrowserBase is not configured on this server",
      },
    ],
  },
  {
    id: "delete-browser-sessions",
    method: "DELETE",
    path: "/browser/sessions?id={id}",
    title: "End Browser Session",
    description:
      "End a BrowserBase session early. Idempotent, so it is safe to call from window.onbeforeunload.",
    queryParams: [
      {
        name: "id",
        type: "string",
        required: true,
        description: "BrowserBase session id",
      },
    ],
    responseExample: `{
  "ended": true,
  "id": "bb_session_abc123"
}`,
    notes: [
      "Ownership is enforced the same way as on GET: another user's session id is a 403.",
      "This call is what bills the session's metered seconds and releases its concurrency slot. A session nobody ends explicitly is reclaimed by the periodic cleanup sweep instead, so calling this promptly frees capacity for everyone on the deployment.",
    ],
    errors: [
      { code: 400, description: "Missing session id" },
      { code: 401, description: "Unauthorized" },
      { code: 403, description: "That session belongs to another user" },
      {
        code: 503,
        description: "BrowserBase is not configured on this server",
      },
    ],
  },
  {
    id: "get-version",
    method: "GET",
    path: "/api/version (not under /api/v3)",
    title: "Version Check",
    description: `Compare this server's version against the latest GitHub release. The exact versions and the comparison go to signed-in staff only; everyone else gets the same keys without them. To find out which API versions to call, use GET /api/health instead. Like /api/health it does NOT sit under the /api/v3 base URL: the full path is ${APP_URL}/api/version, and composing it against the base URL would give you ${APP_URL}/api/v3/api/version, which 404s.`,
    responseExample: `// Signed-in staff
{
  "current": "${APP_VERSION}",
  "engine": "${ENGINE_VERSION}",
  "latest": "${APP_VERSION}",
  "status": "up-to-date",
  "message": "You're running the latest version.",
  "release_url": "https://github.com/${APP_REPO}/releases/tag/v${APP_VERSION}"
}

// Everyone else
{
  "current": "${APP_VERSION.split(".")[0]}",
  "engine": null,
  "latest": null,
  "status": "unknown",
  "message": "Sign in as staff to compare this server with the latest release.",
  "release_url": "https://github.com/${APP_REPO}/releases"
}`,
    notes: [
      "status: up-to-date | behind | ahead | unknown",
      "Why the split: an exact version, or a behind verdict, tells anyone which published advisories apply to this server. Staff also see both in the admin Updater.",
      "For everyone else, current is only the release line and engine is null. Both keys stay for 4.0.x because shipped clients read them; they are removed in 4.1.",
      "For staff, current is the compiled APP_VERSION on every path. When status is unknown (GitHub answered non-2xx, or the call threw or timed out) latest is null and release_url points at the releases index. The GitHub call is cached for an hour, and a cache hit gives a normal status, never unknown. The staff answer is sent with Cache-Control: private, no-store.",
      "Always 200. The failure modes are reported in the body via status: unknown, not as an HTTP error.",
    ],
    errors: [],
  },
  {
    id: "get-health",
    method: "GET",
    path: "/api/health (not under /api/v3)",
    title: "API and Client Versions",
    description: `Which API versions this server answers, which one is retiring and when, and which client releases are current. No sign-in. Ask it before you know which version to call: it sits outside every versioned base URL, at ${APP_URL}/api/health, and will not move.`,
    responseExample: `{
  "status": "ok",
  "api": {
    "current": "${API_CURRENT_VERSION}",
    "supported": ${JSON.stringify(CONFIG_API_SUPPORTED_VERSIONS)},
    "deprecated": []
  },
  "clients": ${JSON.stringify(CLIENT_VERSIONS, null, 2).replace(/\n/g, "\n  ")}
}`,
    notes: [
      "A client stays pinned to the API version it was built for and never switches on its own. It uses this answer to warn: a newer release is out (latest), its own release is below minimum, or its API version is listed under deprecated with the date it retires. Moving to a newer API version means installing a newer client.",
      'deprecated lists { "version", "sunset" } pairs and is empty until a retirement is scheduled. sunset is the same date the Sunset response header carries.',
      "status is ok, or degraded when the database did not answer. Nothing else about the server is reported: no app, engine, framework or dependency version, and no build or commit. This is not a readiness probe; point a load balancer at /api/v3/health.",
      `Cached for ${HEALTH_MAX_AGE_SECONDS} seconds (Cache-Control: public, max-age=${HEALTH_MAX_AGE_SECONDS}). A degraded answer is sent with no-store.`,
      `Limited to ${HEALTH_RATE_LIMIT.maxAttempts} requests per IP address every ${HEALTH_RATE_LIMIT.windowSeconds} seconds (an IPv6 address counts by its /64). Over that it answers 429 with Retry-After.`,
    ],
    errors: [
      {
        code: 429,
        description:
          "Too many requests from this address; wait Retry-After seconds",
      },
    ],
  },
  {
    id: "get-finding-types",
    method: "GET",
    path: "/finding-types",
    title: "Finding Types",
    description:
      "Returns the full catalogue of detection checks. Use this to display human-readable titles, categorize findings, or build SDKs that know every check ID ahead of time.",
    // The example used to show the legacy-only numbers (count 754, and the
    // six categories the page checks land in one release behind), which
    // contradicted the note below it. count is interpolated from the
    // generated constant so it cannot go stale again; the per-category map
    // has no generated equivalent, so it is the real combined
    // getCategoryCounts() output (legacy JSON + page checks).
    responseExample: `{
  "success": true,
  "count": ${EXACT_CHECK_COUNT},
  "categories": {
    "content": 155,
    "headers": 145,
    "code": 121,
    "secrets-extended": 62,
    "information-disclosure": 53,
    "vibe-code": 37,
    "cookies": 37,
    "api": 36,
    "client-side": 26,
    "configuration": 24,
    "email": 22,
    "supply-chain": 21,
    "dns": 19,
    "host-validation": 13,
    "tls": 11,
    "ssl": 7,
    "active-probes": 5,
    "reputation": 3
  },
  "data": [
    {
      "id": "hsts-missing",
      "type": "header",
      "title": "HSTS Header Missing",
      "category": "headers",
      "severity": "medium",
      "description": "HTTP Strict Transport Security header is not set."
    },
    {
      "id": "csp-missing",
      "type": "header",
      "title": "Content Security Policy Header Missing",
      "category": "headers",
      "severity": "medium",
      "description": "Content Security Policy header is not set."
    }
  ]
}`,
    notes: [
      "Unauthenticated.",
      `Backed by lib/scanner/checks-data/*.json (${EXACT_LEGACY_CHECK_COUNT} legacy checks) plus lib/scanner/checks/page-checks/ (${EXACT_PAGE_CHECK_COUNT} checks on the newer PageCheck architecture, described in Architecture): ${TOTAL_CHECKS_LABEL} entries across ${EXACT_CHECK_CATEGORY_COUNT} categories at the time of writing. Read count from the response rather than hardcoding it.`,
      "Each legacy category has its own JSON file and a matching detector module under lib/scanner/checks/. The newer page-content checks declare their own metadata inline instead of a JSON file.",
      "type values come from the per-category JSON schema: header, combined, content, and so on.",
    ],
    errors: [],
  },
  {
    id: "get-keys",
    method: "GET",
    path: "/keys",
    title: "List API Keys",
    description:
      "List API keys for the authenticated user. Secret values are never returned.",
    responseExample: `{
  "keys": [
    {
      "id": 1,
      "key_prefix": "vr_live_abc12345",
      "name": "CI",
      "daily_limit": 100,
      "created_at": "2026-03-10T15:30:00.000Z",
      "last_used_at": "2026-03-10T16:00:00.000Z",
      "revoked_at": null,
      "scopes": ["scan:write", "scan:read"],
      "bound_ip": null,
      "usage_today": 12
    }
  ]
}`,
    notes: [
      "The prefix field is named key_prefix, not prefix.",
      "usage_today counts requests in the last 24 hours, not since midnight.",
      "scopes is null on keys created before scopes existed. A null there means the key behaves as if it had every scope.",
      "bound_ip is the network the key pinned itself to the first time it was used, or null. It only exists when the deployment has API_KEY_IP_BINDING_ENABLED on, and it is the answer to the most confusing failure this API has: a key that worked yesterday returning 403 today because the request came from somewhere else. POST /keys/{id}/reset-binding clears it.",
    ],
    errors: [{ code: 401, description: "Unauthorized (session required)" }],
  },
  {
    id: "post-keys",
    method: "POST",
    path: "/keys",
    title: "Create API Key",
    description:
      "Generate a new API key. The raw value is returned ONLY in this response, so copy and store it immediately. The number of active keys you can hold depends on your plan.",
    requestBody: `{
  "name": "CI",
  "scopes": ["scan:write", "scan:read"]
}`,
    responseExample: `{
  "key": {
    "id": 1,
    "key_prefix": "vr_live_abc12345",
    "name": "CI",
    "daily_limit": 100,
    "created_at": "2026-03-10T15:30:00.000Z",
    "scopes": ["scan:write", "scan:read"],
    "raw_key": "vr_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx"
  }
}`,
    notes: [
      "Returns HTTP 201, not 200. There is no top-level id or name: everything is under key.",
      "raw_key is shown exactly once. The server stores only the encrypted form + a SHA-256 fingerprint.",
      "daily_limit is your plan's API request allowance, not a per-key setting: 25 on Free, 100 on Core Supporter, 5,000 on Pro Supporter, effectively unlimited on Elite Supporter. It follows your plan: change plan and every existing key enforces the new number on its next request, with nothing to rotate or recreate.",
      "scopes is optional and defaults to scan:write + scan:read. scan:delete is deliberately not a default: request it explicitly if the key needs to delete history.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Active-key limit for your plan reached, unknown scope requested, empty scope list, or invalid body",
      },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description: "API keys are disabled on this deployment",
      },
      {
        code: 429,
        description: "Too many keys created too quickly; carries Retry-After",
      },
    ],
  },
  {
    id: "post-keys-rotate",
    method: "POST",
    path: "/keys/{id}/rotate",
    title: "Rotate API Key",
    description:
      "Replace the key's secret in place. The row is updated, not deleted and recreated: the id, name and scopes are preserved. Returns the new raw key once.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Key ID to rotate",
      },
    ],
    responseExample: `{
  "success": true,
  "key": {
    "id": 1,
    "key_prefix": "vr_live_def67890",
    "name": "CI",
    "daily_limit": 100,
    "created_at": "2026-03-10T15:30:00.000Z",
    "raw_key": "vr_live_xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",
    "scopes": ["scan:write", "scan:read"]
  }
}`,
    notes: [
      "The id does not change. Anything keyed on it (audit records, per-key dashboards, allow-lists) keeps working across a rotation.",
      "Because the row survives, so does its usage history: today's consumed quota carries over to the rotated key rather than resetting.",
      "On deployments with API key IP binding switched on, rotating also clears the key's bound_ip. The first request made with the new secret pins the network again.",
      "daily_limit reports your current plan's allowance. Rotation is not how a plan change reaches a key: every key is checked against your live plan on each request.",
      "Note the envelope differs from POST /keys: this one wraps the key in { success: true, key } and returns 200.",
    ],
    errors: [
      { code: 400, description: "Invalid key ID" },
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Key not found or already revoked" },
    ],
  },
  {
    id: "post-keys-revoke",
    method: "POST",
    path: "/keys/{id}/revoke",
    title: "Revoke API Key",
    description:
      "Set revoked_at on the key. The key stops working immediately.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Key ID to revoke",
      },
    ],
    responseExample: `{
  "success": true
}`,
    errors: [
      { code: 400, description: "Invalid key ID" },
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Key not found" },
    ],
  },
  {
    id: "post-keys-reset-binding",
    method: "POST",
    path: "/keys/{id}/reset-binding",
    title: "Clear a Key's IP Binding",
    description:
      "Forget the IP a key pinned itself to on first use. Only relevant on deployments that have API-key IP binding switched on; on every other deployment there is nothing bound and this is a no-op that still returns 200.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Key ID whose binding to clear",
      },
    ],
    responseExample: `{
  "success": true
}`,
    notes: [
      "Rotating the key used to be the only way out of a binding mismatch, which forces every consumer of that key to be reconfigured for what is usually just a CI runner getting a different address this morning.",
      "The next successful request re-adopts whichever subnet it comes from. This is a recovery action, not a way to switch the feature off.",
      "Session cookie auth. A key cannot clear its own binding, which would defeat the point.",
    ],
    errors: [
      { code: 400, description: "Invalid key ID" },
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Key not found or already revoked" },
    ],
  },
  {
    id: "get-domains",
    method: "GET",
    path: "/domains",
    title: "List Domains",
    description:
      "Your verified and pending domains, plus any assigned to a team you belong to.",
    responseExample: `{
  "domains": [
    {
      "id": 12,
      "domain": "example.com",
      "team_id": null,
      "status": "verified",
      "verification_method": "dns_txt",
      "created_at": "2026-08-01T00:00:00.000Z",
      "verified_at": "2026-08-01T00:05:00.000Z",
      "last_checked_at": "2026-08-01T00:05:00.000Z",
      "last_check_error": null,
      "verificationRecordName": "_vulnradar-verify.example.com"
    }
  ]
}`,
    errors: [{ code: 401, description: "Unauthorized" }],
  },
  {
    id: "post-domains",
    method: "POST",
    path: "/domains",
    title: "Add a Domain",
    description:
      "Add a domain (or subdomain) pending verification. Returns a fresh DNS TXT record to publish. Verifying a domain covers every subdomain under it; it does not require ownership proof up front, since publishing the returned token in DNS is exactly what proves it.",
    requestBody: `{
  "domain": "example.com"
}`,
    responseExample: `{
  "id": 12,
  "domain": "example.com",
  "status": "pending",
  "createdAt": "2026-08-01T00:00:00.000Z",
  "verificationRecordName": "_vulnradar-verify.example.com",
  "verificationRecordValue": "vulnradar-verify=<64-char token>"
}`,
    notes: [
      "domain accepts a bare domain, a www.-prefixed domain, or a full URL (only its hostname is used). It is NOT collapsed to its registrable root: adding blog.example.com verifies exactly that (and everything under it), not example.com.",
      "Publish the returned value as a TXT record at the returned name, then call POST /domains/{id}/verify.",
      "Re-adding a domain you already have a row for returns that row's existing instructions instead of creating a duplicate (status 200, alreadyExists: true).",
      "Rate-limited per account, 20 additions per hour by default. It is an admin setting, so a self-hosted instance may have raised or lowered it.",
    ],
    errors: [
      { code: 400, description: "Missing or invalid domain" },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description: "Domain verification is disabled on this deployment",
      },
      { code: 429, description: "Rate limit exceeded" },
    ],
  },
  {
    id: "post-domains-verify",
    method: "POST",
    path: "/domains/{id}/verify",
    title: "Verify a Domain Now",
    description:
      "Looks up the DNS TXT record right now and updates the domain's status. Safe to call repeatedly while fixing a typo'd record.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Domain ID to verify",
      },
    ],
    responseExample: `{
  "verified": true,
  "status": "verified"
}`,
    notes: [
      "DNS changes can take a few minutes to propagate -- a failed check is not final, just retry once the record has had time to spread.",
      "Rate-limited per account, 30 attempts per hour by default. It is an admin setting, so a self-hosted instance may have raised or lowered it.",
      "A verified domain is also periodically re-checked in the background (roughly every 30 days). If the TXT record no longer resolves -- the domain changed hands, DNS was repointed, or it expired -- status moves to reverify_failed and active-probes scope for it is revoked automatically until this endpoint is called again successfully.",
    ],
    errors: [
      { code: 400, description: "Invalid domain id" },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "Domain verification is disabled on this deployment, or you don't have write access to this domain",
      },
      { code: 404, description: "Domain not found" },
      { code: 429, description: "Rate limit exceeded" },
      {
        code: 503,
        description:
          "DNS did not answer, so the domain's status was left unchanged. Retry in a moment.",
      },
    ],
  },
  {
    id: "delete-domains",
    method: "DELETE",
    path: "/domains?id={id}",
    title: "Remove a Domain",
    description:
      "Removes a domain. Active Probing stops being allowed against it (and its subdomains) immediately.",
    queryParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Domain ID to remove",
      },
    ],
    responseExample: `{
  "success": true
}`,
    errors: [
      { code: 400, description: "Missing domain id" },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description: "You don't have permission to remove this domain",
      },
      { code: 404, description: "Domain not found" },
    ],
  },
  {
    id: "patch-domains-id",
    method: "PATCH",
    path: "/domains/{id}",
    title: "Assign a Domain to a Team",
    description:
      "Share a verified domain with a team so its members' scans can use it, or send teamId: null to make it personal again.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Domain ID to reassign",
      },
    ],
    requestBody: `{
  "teamId": 7
}`,
    responseExample: `{
  "id": 12,
  "domain": "example.com",
  "team_id": 7,
  "status": "verified",
  "verification_method": "dns_txt",
  "created_at": "2026-08-01T00:00:00.000Z",
  "verified_at": "2026-08-01T00:12:00.000Z",
  "last_checked_at": "2026-08-30T04:00:00.000Z",
  "last_check_error": null
}`,
    notes: [
      "Owner-only, matching the rule on webhooks. A team member with write access may USE a shared domain, but deciding who a proof of ownership is shared with belongs to whoever proved it.",
      "teamId must name a team you can write into. A team you only have read access to, or one you are not in at all, is a 400 rather than a silent no-op.",
      "A domain that is not yours returns 404, not 403. There is no read-only variant of this action, so a non-owner learns nothing about whether the id is real.",
      "The response is the updated row, flat, using its database column names.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Body carried no teamId, teamId was neither an integer nor null, or it names a team you cannot write into",
      },
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Domain not found, or you are not its owner" },
    ],
  },
  {
    id: "get-webhooks",
    method: "GET",
    path: "/webhooks",
    title: "List Webhooks",
    description:
      "Your webhooks plus any assigned to a team you belong to. Team co-membership alone is enough to read them; all team roles can view, but a teammate who cannot edit a webhook sees url_host instead of its full URL.",
    responseExample: `{
  "webhooks": [
    {
      "id": 3,
      "url": "https://hooks.example.com/vulnradar",
      "url_host": "hooks.example.com",
      "name": "CI alerts",
      "type": "generic",
      "active": true,
      "team_id": null,
      "events": ["scan.completed", "scan.regressed"],
      "min_severity": null,
      "consecutive_failures": 0,
      "paused_by_system": false,
      "created_at": "2026-08-01T00:00:00.000Z"
    }
  ]
}`,
    notes: [
      "url is null for a teammate without write access to the webhook, because a Discord or Slack webhook URL is the credential for posting to that channel. url_host names the host either way.",
      "The signing secret is never returned here. It is shown once when the webhook is created and once more when it is rotated, the same contract an API key's raw value has.",
      "Session cookie auth: an API key cannot reach the webhook routes.",
      `consecutive_failures counts failed events in a row; at ${FAILURE_PAUSE_THRESHOLD}, or at once on a 410 Gone, the webhook pauses itself and paused_by_system is true.`,
    ],
    errors: [{ code: 401, description: "Unauthorized" }],
  },
  {
    id: "post-webhooks",
    method: "POST",
    path: "/webhooks",
    title: "Create a Webhook",
    description:
      "Register a public HTTPS endpoint to be called when a scan completes.",
    requestBody: `{
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "auto",
  "events": ["scan.completed", "scan.regressed"],
  "min_severity": null
}`,
    responseExample: `{
  "id": 3,
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "generic",
  "active": true,
  "created_at": "2026-08-01T00:00:00.000Z",
  "secret": "<64 hex chars, shown once>"
}`,
    notes: [
      "secret is returned exactly once, in this response. Store it now: nothing else ever returns it. The only way to get a new one is to rotate, either with POST /webhooks/{id}/rotate-secret or with the rotate button on the Webhooks page.",
      "Sign-check every delivery against it. That is the only thing separating a real delivery from anyone who learned your endpoint URL.",
      'type is "auto" (or omitted) to detect the payload format from the URL, or one of "discord", "slack", "generic" to force it. Any other value is a 400: it used to be stored verbatim, and since delivery only recognises those three names, a webhook saved as "Discord" silently received generic JSON forever.',
      "https only, and the URL is checked against the same private-address guard the scanner uses, so localhost, link-local and private-range targets are refused.",
      "The number of webhooks you can hold is capped by your plan.",
      "events is optional: a non-empty list of scan.completed and scan.regressed. Without it a Discord or Slack webhook gets scan.regressed only and any other webhook gets both. min_severity is optional too: a severity name below which nothing is sent.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Missing or unparseable URL, a non-HTTPS or blocked target, or the plan limit is reached",
      },
      { code: 401, description: "Unauthorized" },
      { code: 403, description: "Webhooks are disabled on this deployment" },
    ],
  },
  {
    id: "patch-webhooks",
    method: "PATCH",
    path: "/webhooks",
    title: "Send a Test Payload",
    description:
      "Deliver a one-off test payload so you can confirm a webhook is wired up. This does NOT edit the webhook; PATCH /webhooks/{id} does that.",
    requestBody: `{
  "id": 3
}`,
    responseExample: `{
  "success": true,
  "message": "Test webhook sent successfully"
}`,
    notes: [
      "The two PATCH routes are easy to confuse: PATCH /webhooks with { id } in the body sends a test, PATCH /webhooks/{id} with the id in the path edits the resource.",
      "The stored URL is re-validated against the private-address guard before the call, since DNS may have moved since registration.",
      "A failed test comes back as { success: false, error }, not the bare { error } most of this API uses. When your endpoint answered with an error status, the text names that status and the start of what it returned.",
      "Needs write access: a viewer-role co-member gets 403.",
      "Limited per account and per destination. A 429 carries Retry-After.",
    ],
    errors: [
      {
        code: 400,
        description: "Missing id, or the target is now refused",
      },
      { code: 401, description: "Unauthorized" },
      {
        code: 403,
        description:
          "No write access to this webhook, or webhooks are disabled on this deployment",
      },
      { code: 404, description: "Webhook not found" },
      { code: 429, description: "Too many test deliveries" },
      {
        code: 502,
        description:
          "Your endpoint answered with an error, or could not be reached",
      },
      { code: 504, description: "Your endpoint did not answer in time" },
    ],
  },
  {
    id: "patch-webhooks-id",
    method: "PATCH",
    path: "/webhooks/{id}",
    title: "Edit, Pause, or Reassign a Webhook",
    description:
      "Update a webhook in place. Send at least one of active, url, name, type or teamId; an absent field is left alone.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Webhook ID to edit",
      },
    ],
    requestBody: `{
  "active": false
}`,
    responseExample: `{
  "id": 3,
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "generic",
  "active": false,
  "team_id": null,
  "created_at": "2026-08-01T00:00:00.000Z"
}`,
    notes: [
      "active: false pauses delivery while keeping the id and the secret, which is what you want during an incident on the receiving side. Deleting and recreating changes both.",
      "teamId, url and type are owner-only; active and name need write access. A read-only co-member gets 403 because they legitimately know the webhook exists; a caller with no access at all gets 404.",
      "A new url is re-validated the same way POST /webhooks validates it. Sending url: null, or the url_host from GET, is refused.",
    ],
    errors: [
      {
        code: 400,
        description:
          "Invalid id, a body with nothing to update, or a blocked URL",
      },
      { code: 401, description: "Unauthorized" },
      { code: 403, description: "Read access but not write access" },
      { code: 404, description: "Webhook not found" },
    ],
  },
  {
    id: "post-webhooks-rotate-secret",
    method: "POST",
    path: "/webhooks/{id}/rotate-secret",
    title: "Rotate a Webhook's Signing Secret",
    description:
      "Issue a new HMAC signing secret in place: same row, same id, same URL.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Webhook ID whose secret to replace",
      },
    ],
    responseExample: `{
  "id": 3,
  "url": "https://hooks.example.com/vulnradar",
  "name": "CI alerts",
  "type": "generic",
  "active": true,
  "created_at": "2026-08-01T00:00:00.000Z",
  "secret": "<new 64 hex chars, shown once>"
}`,
    notes: [
      "Before this existed, a leaked signing secret could only be dealt with by deleting the webhook and creating a new one, which changes the id and breaks the consumer's configuration for what should be a credential swap.",
      "Every signature your consumer is currently verifying becomes invalid the moment this returns. Deploy the new secret first, or accept a gap.",
      "Owner-only, not merely team-write: a team member with write access can edit or pause a webhook, but this is an ownership-level decision.",
    ],
    errors: [
      { code: 400, description: "Invalid webhook id" },
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Webhook not found, or you are not its owner" },
    ],
  },
  {
    id: "get-webhooks-deliveries",
    method: "GET",
    path: "/webhooks/{id}/deliveries",
    title: "Read a Webhook's Delivery Log",
    description:
      "The 50 most recent delivery attempts, newest first, so a failing webhook can be diagnosed from what actually came back rather than by guessing.",
    pathParams: [
      {
        name: "id",
        type: "number",
        required: true,
        description: "Webhook ID whose attempts to read",
      },
    ],
    responseExample: `{
  "deliveries": [
    {
      "id": 981,
      "event_type": "scan.completed",
      "http_status": 200,
      "response_snippet": "ok",
      "attempted_at": "2026-08-30T04:00:03.120Z"
    },
    {
      "id": 980,
      "event_type": "scan.completed",
      "http_status": null,
      "response_snippet": "Blocked: target resolves to a private address",
      "attempted_at": "2026-08-29T04:00:02.480Z"
    }
  ]
}`,
    notes: [
      "http_status is null on a network error or a blocked target; response_snippet then carries the error text instead of a body.",
      "Neither field ever contains the request payload, so the log is safe to read without exposing what was sent.",
      "Fixed at 50 rows with no paging. There is no older page: this is a recent-attempts view, not an audit trail.",
      "Read access follows the list: the owner, or a co-member of the team the webhook is assigned to. A teammate without write access gets response_snippet: null, because a receiver's error page can echo the path it was called on.",
    ],
    errors: [
      { code: 400, description: "Invalid webhook id" },
      { code: 401, description: "Unauthorized" },
      { code: 404, description: "Webhook not found, or no access to it" },
    ],
  },
  {
    id: "delete-webhooks",
    method: "DELETE",
    path: "/webhooks",
    title: "Delete a Webhook",
    description: "Remove a webhook so it stops being called.",
    requestBody: `{
  "id": 3
}`,
    responseExample: `{
  "success": true
}`,
    notes: [
      "The id goes in the body, not the path or the query string, unlike DELETE /domains.",
      "Prefer PATCH /webhooks/{id} with active: false if you only want to stop deliveries for a while: deleting loses the id and the secret.",
    ],
    errors: [
      { code: 401, description: "Unauthorized" },
      { code: 403, description: "No write access to this webhook" },
      {
        code: 404,
        description:
          "No webhook with that id, or one you cannot see. Both answer 404 on purpose, so a caller cannot use the status to learn which ids exist.",
      },
    ],
  },
];

const tocItems: TocItem[] = [
  { id: "overview", label: "Overview" },
  { id: "authentication", label: "Authentication" },
  { id: "endpoints", label: "Endpoints" },
  ...endpoints.map((e) => ({ id: e.id, label: e.title, level: 2 })),
  { id: "code-examples", label: "Code Examples" },
  { id: "ci-cd", label: "CI/CD Gating" },
  { id: "rate-limiting", label: "Rate Limiting" },
  { id: "error-handling", label: "Error Handling" },
  { id: "best-practices", label: "Best Practices" },
  { id: "moved-to-internal", label: "Moved to Internal" },
];

const codeExamples: CodeExamples = {
  curl: {
    scan: `BASE="${APP_URL}/api/v3"
AUTH="Authorization: Bearer YOUR_API_KEY"

started=$(curl -sS --fail-with-body --max-time 30 -X POST "$BASE/scan" -H "$AUTH" \\
  -H "Content-Type: application/json" \\
  -d '{"url": "example.com", "portScan": true}') || { echo "$started" >&2; exit 1; }
SCAN_ID=$(jq -r .scanId <<<"$started")

# Poll every 3 seconds and give up at the ${SCANNING.TIMEOUT_SECONDS} second scan timeout.
# GET /scan/status does not use up any daily quota.
deadline=$((SECONDS + ${SCANNING.TIMEOUT_SECONDS}))
status=""
until [ "$status" = completed ] || [ "$status" = failed ]; do
  [ "$SECONDS" -lt "$deadline" ] || { echo "scan timed out" >&2; exit 1; }
  sleep 3
  job=$(curl -sS --fail-with-body --max-time 30 "$BASE/scan/status/$SCAN_ID" -H "$AUTH") || { echo "$job" >&2; exit 1; }
  status=$(jq -r .status <<<"$job")
done
[ "$status" = completed ] || { jq -r .error <<<"$job" >&2; exit 1; }

echo "$job" | jq '.result.findings'`,
    history: `curl -X GET "${APP_URL}/api/v3/history" \\
  -H "Authorization: Bearer YOUR_API_KEY"`,
    detail: `# SCAN_ID is the opaque "id" string from GET /history
curl -X GET "${APP_URL}/api/v3/history/SCAN_ID" \\
  -H "Authorization: Bearer YOUR_API_KEY"`,
  },
  javascript: {
    scan: `const headers = { 'Authorization': 'Bearer YOUR_API_KEY' };

const started = await fetch('${APP_URL}/api/v3/scan', {
  method: 'POST',
  headers: { ...headers, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    url: 'example.com',
    portScan: true
  })
});
if (!started.ok) throw new Error(await started.text());
const { scanId } = await started.json();

// Poll every 2 seconds. GET /scan/status does not use up any daily quota.
// Stop at the ${SCANNING.TIMEOUT_SECONDS} second scan timeout, after which the server fails the job itself.
async function waitForScan(id) {
  const deadline = Date.now() + ${SCANNING.TIMEOUT_SECONDS * 1000};
  while (Date.now() < deadline) {
    const res = await fetch(\`${APP_URL}/api/v3/scan/status/\${id}\`, { headers });
    if (res.status === 429) {
      const wait = Number(res.headers.get('Retry-After')) || 5;
      await new Promise((r) => setTimeout(r, wait * 1000));
      continue;
    }
    if (!res.ok) throw new Error(\`\${res.status} \${await res.text()}\`);
    const job = await res.json();
    if (job.status === 'completed') return job.result;
    if (job.status === 'failed') throw new Error(job.error);
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error('Scan did not finish before the deadline');
}
const result = await waitForScan(scanId);
console.log(result.findings);`,
    history: `const response = await fetch('${APP_URL}/api/v3/history', {
  headers: { 'Authorization': 'Bearer YOUR_API_KEY' }
});
const { scans } = await response.json();`,
    detail: `// scanId is the opaque "id" string from GET /history, not a number
const response = await fetch(\`${APP_URL}/api/v3/history/\${scanId}\`, {
  headers: { 'Authorization': 'Bearer YOUR_API_KEY' }
});
const scan = await response.json();`,
  },
  python: {
    scan: `import time
import requests

BASE = "${APP_URL}/api/v3"
HEADERS = {"Authorization": "Bearer YOUR_API_KEY"}

started = requests.post(
    f"{BASE}/scan",
    headers=HEADERS,
    json={"url": "example.com", "portScan": True},
    timeout=30,
)
if not started.ok:
    raise RuntimeError(started.text)
scan_id = started.json()["scanId"]

# Poll every 2 seconds. GET /scan/status does not use up any daily quota.
# Stop at the ${SCANNING.TIMEOUT_SECONDS} second scan timeout, after which the server fails the job itself.
deadline = time.monotonic() + ${SCANNING.TIMEOUT_SECONDS}  # seconds
while True:
    if time.monotonic() > deadline:
        raise TimeoutError("Scan did not finish before the deadline")
    res = requests.get(f"{BASE}/scan/status/{scan_id}", headers=HEADERS, timeout=30)
    if res.status_code == 429:
        time.sleep(int(res.headers.get("Retry-After", "5")))
        continue
    if not res.ok:
        raise RuntimeError(f"{res.status_code} {res.text}")
    job = res.json()
    if job["status"] == "completed":
        result = job["result"]
        break
    if job["status"] == "failed":
        raise RuntimeError(job.get("error"))
    time.sleep(2)

print(f"Total findings: {result['summary']['total']}")
for finding in result["findings"]:
    print(f"[{finding['severity'].upper()}] {finding['title']}")`,
    history: `import requests

res = requests.get("${APP_URL}/api/v3/history", headers={"Authorization": "Bearer YOUR_API_KEY"})
res.raise_for_status()

for scan in res.json()["scans"]:
    print(scan["id"], scan["url"], scan["scanned_at"])
    print(f"  Findings: {scan['findings_count']}")`,
    detail: `import requests

# scan_id is the opaque "id" string from GET /history, not a number
res = requests.get(
    f"${APP_URL}/api/v3/history/{scan_id}",
    headers={"Authorization": "Bearer YOUR_API_KEY"},
)
res.raise_for_status()
scan = res.json()

print(scan["url"])
for finding in scan["findings"]:
    print(finding["title"], finding["severity"])`,
  },
};

export default function APIDocsPage() {
  return (
    <div className="space-y-12 sm:space-y-16">
      {/* Here, not in app/docs/api/layout.tsx, which also wraps the
          playground. A JSON-LD block is data, not script, so it needs no
          CSP nonce. */}
      <BreadcrumbStructuredData
        items={[
          { name: "Home", path: "/" },
          { name: "Docs", path: "/docs" },
          { name: "API Reference", path: "/docs/api" },
        ]}
      />
      <TechArticleStructuredData
        title="API Reference"
        description="REST API reference for the scanner: authentication, scan and bulk-scan endpoints, response schema, finding IDs, severity levels, and error codes."
        path="/docs/api"
      />
      <DocsTocSpy items={tocItems} />
      <DocsHero
        id="top"
        badge="v3 API"
        title="API Reference"
        description={`Complete documentation for the ${APP_NAME} REST API. Integrate automated vulnerability scanning into your applications, CI/CD pipelines, or custom security tools.`}
        stats={[
          { value: "v3", label: "Version on this page" },
          { value: "By plan", label: "Daily quota" },
          { value: "Bearer", label: "Auth method" },
        ]}
      />

      <DocsSection id="overview" title="Overview">
        <div className="max-w-[68ch] space-y-3 text-sm leading-relaxed text-muted-foreground sm:text-base">
          <p>
            Every endpoint on this page lives under{" "}
            <InlineCode>{APP_URL}/api/v3/</InlineCode>. This build answers{" "}
            <InlineCode>
              {JSON.stringify(CONFIG_API_SUPPORTED_VERSIONS)}
            </InlineCode>{" "}
            (<InlineCode>CONFIG_API_SUPPORTED_VERSIONS</InlineCode>) and
            advertises <InlineCode>{API_CURRENT_VERSION}</InlineCode> as
            current. There is no <InlineCode>/api/v1</InlineCode> or{" "}
            <InlineCode>/api/v2</InlineCode> route tree to fall back to.
          </p>
          <p>
            Authentication is either the session cookie the web app already
            holds, or a Bearer API key prefixed{" "}
            <InlineCode>vr_live_</InlineCode> (
            <InlineCode>CONFIG_API_KEY_PREFIX</InlineCode>). Which one you use
            changes how quota is counted, so read{" "}
            <Link
              href="/docs/rate-limits"
              className="text-primary underline-offset-2 hover:underline"
            >
              Rate Limits
            </Link>{" "}
            before you wire this into CI.
          </p>
          <p className="max-w-[68ch] text-sm text-muted-foreground">
            Prefer a machine-readable spec? The{" "}
            <Link
              href="/api/v3/openapi.json"
              className="text-primary underline-offset-2 hover:underline"
            >
              OpenAPI 3.1 description
            </Link>{" "}
            of this API lives at <InlineCode>/api/v3/openapi.json</InlineCode>.
            Import it into Postman, Insomnia, or Bruno, or try calls right in
            the browser on the{" "}
            <Link
              href="/docs/api/playground"
              className="text-primary underline-offset-2 hover:underline"
            >
              API playground
            </Link>
            .
          </p>
        </div>
      </DocsSection>

      <DocsSection id="authentication" title="Authentication">
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-10">
          <div className="min-w-0 space-y-3">
            <h3 className="text-base font-medium text-foreground">
              Getting a key
            </h3>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm leading-relaxed text-muted-foreground marker:text-primary">
              <li>Sign in to your {APP_NAME} account.</li>
              <li>
                Go to <DocsUiPath to="profile.developer.apiKeys" />.
              </li>
              <li>
                Click <strong className="text-foreground">Create key</strong>.
              </li>
              <li>
                Copy the raw key now. It is shown once. The server keeps only an
                AES-256-GCM-encrypted copy and a SHA-256 fingerprint, so it
                cannot show it to you again.
              </li>
            </ol>
          </div>

          <div className="min-w-0 space-y-4">
            <CodeBlock
              code="Authorization: Bearer YOUR_API_KEY_HERE"
              language="http"
            />
            <DocsCallout variant="warning" title="Keys leak, so rotate them">
              <p>
                Each plan caps how many active keys you can hold (one on the
                free tier, more on paid plans). Keep them out of version control
                and rotate with{" "}
                <InlineCode>POST /api/v3/keys/[id]/rotate</InlineCode>, which
                swaps the secret in place: the old secret stops working
                immediately, and the key&rsquo;s id, name, scopes and
                today&rsquo;s usage count carry over.
              </p>
            </DocsCallout>
            <DocsCallout variant="info" title="Scopes">
              <p>
                Each key carries scopes: <InlineCode>scan:write</InlineCode>{" "}
                (start scans), <InlineCode>scan:read</InlineCode> (read history
                and reports), and <InlineCode>scan:delete</InlineCode> (delete
                scans). New keys default to write and read; choose the set when
                you create a key under{" "}
                <DocsUiPath to="profile.developer.apiKeys" />. A route you call
                without the scope it needs returns 403 naming the missing one.
              </p>
            </DocsCallout>
          </div>
        </div>
      </DocsSection>

      <DocsSection id="endpoints" title="Endpoints">
        <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-1 text-xs text-muted-foreground">
          <div className="flex min-w-0 items-baseline gap-1.5">
            <dt>Base URL</dt>
            <dd>
              <InlineCode className="break-all text-foreground">
                {APP_URL}/api/v3
              </InlineCode>
            </dd>
          </div>
          <div className="flex items-baseline gap-1.5">
            <dt>Documented endpoints</dt>
            <dd className="tabular-nums text-foreground">{endpoints.length}</dd>
          </div>
        </dl>

        <div className="flex flex-col gap-3 rounded-lg border border-primary/20 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between sm:p-5">
          <div className="min-w-0">
            <h3 className="text-sm font-semibold text-foreground">
              Try these calls in your browser
            </h3>
            <p className="mt-1 text-xs text-muted-foreground sm:text-sm">
              The API Playground loads this same spec and sends real requests:
              pick an endpoint, paste a key, and read the live response. Your
              key stays in the browser and is never stored.
            </p>
          </div>
          <Link
            href="/docs/api/playground"
            className="inline-flex shrink-0 items-center gap-1.5 self-start rounded-md bg-primary px-3.5 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90 sm:self-auto"
          >
            Open the API Playground
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        <EndpointTable
          caption="Every documented endpoint, with a link to its full reference"
          endpoints={endpoints.map((e) => ({
            method: e.method,
            endpoint: e.path,
            description: e.title,
            href: `#${e.id}`,
          }))}
        />

        <div className="space-y-6">
          {endpoints.map((endpoint) => (
            <EndpointCard key={endpoint.id} {...endpoint} />
          ))}
        </div>
      </DocsSection>

      <DocsSection id="code-examples" title="Code Examples">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The same three calls in curl, JavaScript, and Python. Swap the
          placeholder key and they run as-is. The curl tab needs bash and jq.
          The Python tab uses plain <InlineCode>requests</InlineCode>. The{" "}
          <InlineCode>vulnradar</InlineCode> package on PyPI targets the retired
          v2 API and does not work against v3 or v4; use{" "}
          <InlineCode>requests</InlineCode> until it is rebuilt. Starting a scan
          is two steps: the create call returns a scan id, and you poll{" "}
          <InlineCode>GET /scan/status/&#123;scanId&#125;</InlineCode> every 2
          to 5 seconds until it finishes. That poll does not consume daily
          quota.
        </p>

        <CodeExampleTabs examples={codeExamples} />
      </DocsSection>

      <DocsSection id="ci-cd" title="CI/CD Gating">
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Finding IDs are stable, so a scan can gate a pull request: fail the
          build when critical or high findings show up, without hand-rolling the
          poll loop yourself.
        </p>
        <CodeBlock
          code={`jobs:
  vulnradar:
    runs-on: ubuntu-latest
    # A scan finishes in minutes; this stops a stuck one holding a runner.
    timeout-minutes: 15
    # The gate reads nothing from the repository and writes nothing to it.
    permissions:
      contents: read
    steps:
      - uses: ${APP_REPO}/.github/actions/scan-gate@v${APP_VERSION} # pinned to this release
        with:
          url: https://your-staging-url.com
          api-key: \${{ secrets.VULNRADAR_TOKEN }}
          # Optional, both default to 0:
          max-critical: 0
          max-high: 0`}
          language="yaml"
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Store your API key as a repo secret named{" "}
          <InlineCode>VULNRADAR_TOKEN</InlineCode>, never hardcoded in the
          workflow. Self-hosting? Point <InlineCode>api-base-url</InlineCode> at
          your own deployment's <InlineCode>/api/v3</InlineCode>.
        </p>
        <DocsCallout variant="warning" title="Pin the ref, do not use @main">
          <p>
            This is a composite action: its only step is a shell block that runs
            inside your job, with your job&rsquo;s full secret set and{" "}
            <InlineCode>GITHUB_TOKEN</InlineCode> in the environment. Pinning to{" "}
            <InlineCode>@main</InlineCode> means every push to this
            repository&rsquo;s default branch executes in your pipeline
            immediately, unreviewed by you. Pin a release tag as shown, or a
            full 40-character commit SHA, which is stronger still because a tag
            can be moved:
          </p>
          {/* The tag follows APP_VERSION so this page never recommends a
              release older than the behaviour it documents: it pinned v3.7.2
              while describing the exit code 2 split, which that release does
              not have. A literal sha cannot follow the version, so the
              reader resolves it; the ^{} dereferences an annotated tag to its
              COMMIT, which is what a pin needs. */}
          <CodeBlock
            code={`git ls-remote https://github.com/${APP_REPO} "refs/tags/v${APP_VERSION}^{}"
# then:
- uses: ${APP_REPO}/.github/actions/scan-gate@<that 40-character sha> # v${APP_VERSION}`}
            language="yaml"
          />
        </DocsCallout>

        <h3 className="pt-2 text-base font-medium text-foreground">
          GitLab CI
        </h3>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The same gate as a GitLab CI job. Add{" "}
          <InlineCode>VULNRADAR_TOKEN</InlineCode> as a masked CI/CD variable,
          then include the template and set the URL:
        </p>
        <CodeBlock
          code={`include:
  - remote: "${APP_URL}/gitlab/vulnradar-scan.gitlab-ci.yml"

vulnradar_scan:
  variables:
    VR_URL: "https://your-staging-url.com"
    # Optional, both default to 0:
    VR_MAX_CRITICAL: "0"
    VR_MAX_HIGH: "0"`}
          language="yaml"
        />
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          Prefer not to include a remote file? Copy the job straight from{" "}
          <Link
            href={`${APP_URL}/gitlab/vulnradar-scan.gitlab-ci.yml`}
            className="text-primary underline-offset-2 hover:underline"
          >
            the template
          </Link>{" "}
          into your own <InlineCode>.gitlab-ci.yml</InlineCode>. Self-hosting?
          Override <InlineCode>VR_API_BASE</InlineCode> with your deployment's{" "}
          <InlineCode>/api/v3</InlineCode>.
        </p>
        <p className="max-w-[68ch] text-sm text-muted-foreground">
          The template and the GitHub Action exit the way the CLI does:{" "}
          <InlineCode>1</InlineCode> when the scan ran and a threshold was
          exceeded, <InlineCode>2</InlineCode> when it could not run. To let an
          outage through while findings still block, add{" "}
          <InlineCode>allow_failure: exit_codes: [2]</InlineCode> to the job.
          The GitHub Action separates the two from v4.0.0; a pin to an older
          release exits <InlineCode>1</InlineCode> for both.
        </p>

        <DocsCallout variant="info" title="POST /scan does not return findings">
          The scan runs as a background job: the create call only returns a{" "}
          <InlineCode>scanId</InlineCode>, so any gate that reads{" "}
          <InlineCode>.summary</InlineCode> straight off that response is
          reading a field that doesn&apos;t exist yet. The action above polls{" "}
          <InlineCode>GET /scan/status/&#123;scanId&#125;</InlineCode> until{" "}
          <InlineCode>status</InlineCode> is <InlineCode>completed</InlineCode>{" "}
          before checking severity counts. Writing your own gate script outside
          GitHub Actions needs to do the same.
        </DocsCallout>
      </DocsSection>

      <DocsSection id="rate-limiting" title="Rate Limiting">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          A per-key daily quota, plus per-IP burst limits on the auth endpoints.
          The numbers, the reset semantics, and worked backoff code are on the{" "}
          <Link
            href="/docs/rate-limits"
            className="text-primary underline-offset-2 hover:underline"
          >
            Rate Limits
          </Link>{" "}
          page. What follows is the part you need while reading this reference.
        </p>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="min-w-0 space-y-2">
            <h3 className="text-base font-medium text-foreground">
              Headers on a successful response
            </h3>
            <CodeBlock
              code={`HTTP/1.1 200 OK
X-RateLimit-Limit: 150
X-RateLimit-Remaining: 147
X-RateLimit-Reset: 2026-03-12T00:00:00.000Z`}
              language="http"
            />
            <p className="text-xs text-muted-foreground">
              These three go out on a Bearer-authenticated{" "}
              <InlineCode>POST /scan</InlineCode> and{" "}
              <InlineCode>POST /scan/crawl</InlineCode>.{" "}
              <InlineCode>POST /scan/bulk</InlineCode> on the session path also
              sends <InlineCode>X-RateLimit-Used</InlineCode> and{" "}
              <InlineCode>X-RateLimit-Policy: daily</InlineCode>. Nothing else
              sends rate-limit headers on a 200: not the session path of{" "}
              <InlineCode>/scan</InlineCode>, and not any{" "}
              <InlineCode>/history</InlineCode> or{" "}
              <InlineCode>/scan/status</InlineCode> read.
            </p>
            <p className="text-xs text-muted-foreground">
              A 429 from a spent <em>key</em> quota is uniform: all five headers
              plus <InlineCode>Retry-After</InlineCode>, on{" "}
              <InlineCode>/scan</InlineCode>,{" "}
              <InlineCode>/scan/crawl</InlineCode>,{" "}
              <InlineCode>/scan/bulk</InlineCode>,{" "}
              <InlineCode>/scan/authenticated</InlineCode> and every{" "}
              <InlineCode>/history</InlineCode> read. The history reads used to
              answer that same limiter with a bare{" "}
              <InlineCode>{"{ error }"}</InlineCode> and no{" "}
              <InlineCode>Retry-After</InlineCode>, so one retry path could not
              cover both. A 429 from a session-path daily quota still carries
              the five <InlineCode>X-RateLimit-*</InlineCode> headers but no{" "}
              <InlineCode>Retry-After</InlineCode>: that counter resets at
              midnight UTC, which <InlineCode>X-RateLimit-Reset</InlineCode>{" "}
              already tells you.
            </p>
          </div>
          <div className="min-w-0 space-y-2">
            <h3 className="text-base font-medium text-foreground">
              Body of a 429
            </h3>
            <CodeBlock
              code={`{
  "error": "Daily scan limit reached. Resets at 2026-03-12T00:00:00Z.",
  "limit": 150,
  "used": 150,
  "remaining": 0,
  "resets_at": "2026-03-12T00:00:00Z"
}`}
              language="json"
            />
          </div>
        </div>

        <DocsCallout variant="info" title="Sessions and keys count separately">
          <p>
            A scan run from the web app decrements a per-user counter. A scan
            run with a Bearer key decrements that key&apos;s counter. The reset
            is midnight UTC for sessions and a rolling 24 hours for keys. Only
            the Bearer path reports its counters in headers on a successful
            scan; the session path returns the quota state in the 429 body when
            you run out.
          </p>
        </DocsCallout>
      </DocsSection>

      <DocsSection id="error-handling" title="Error Handling">
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Standard HTTP status codes. Every error body carries at least an{" "}
          <InlineCode>error</InlineCode> string; quota errors add the counters
          shown above.
        </p>

        <DocsTable
          caption="HTTP status codes returned by the v3 API"
          columns={[
            { key: "code", header: "Status", className: "font-mono" },
            { key: "title", header: "Meaning" },
            {
              key: "description",
              header: "When you see it",
              className: "w-full",
            },
          ]}
          data={[
            {
              code: "400",
              title: "Bad Request",
              description:
                "Missing or invalid request body, an unparseable URL, or a target that fails the SSRF check by resolving to a private or link-local address. Check the field names and types.",
            },
            {
              code: "401",
              title: "Unauthorized",
              description:
                "No session cookie, no Bearer token, or the token is revoked or expired.",
            },
            {
              code: "402",
              title: "Payment Required",
              description:
                "Browserbase minute quota exhausted on POST /browser/sessions. No other endpoint uses this code.",
            },
            {
              code: "403",
              title: "Forbidden",
              description:
                "Authenticated but not authorised: another user's scan, a key missing the scope the route needs, an unaccepted Terms version, a target on the deployment's blocklist, a feature disabled on this deployment, or more crawl pages than your plan allows.",
            },
            {
              code: "404",
              title: "Not Found",
              description:
                "The resource does not exist, or it exists and is not visible to this caller.",
            },
            {
              code: "409",
              title: "Conflict",
              description:
                "The action collides with the resource's current state: cancelling a scan that already finished, an email already in use, or a backup or update already running.",
            },
            {
              code: "413",
              title: "Payload Too Large",
              description:
                "The request or the work it implies exceeds a hard cap, such as an oversized AI conversation.",
            },
            {
              code: "422",
              title: "Unprocessable Entity",
              description:
                "Login could not be confirmed on POST /scan/authenticated or an authenticated crawl (see authReport.reason), or the target could not be reached on the demo and port-scan endpoints. Not used for SSRF or private-IP rejections, which are 400.",
            },
            {
              code: "429",
              title: "Too Many Requests",
              description:
                "Daily quota exhausted or per-IP burst limit hit. Honour Retry-After.",
            },
            {
              code: "500",
              title: "Server Error",
              description:
                "Unexpected server-side failure. Retry with backoff, and open an issue if it persists.",
            },
            {
              code: "502",
              title: "Bad Gateway",
              description:
                "An upstream this endpoint depends on failed or returned nothing: the AI endpoint, the browser service, or the target after a successful login.",
            },
            {
              code: "503",
              title: "Service Unavailable",
              description:
                "A dependency is not configured or not migrated on this deployment, such as Stripe on a billing route. Retrying will not help until the operator fixes it.",
            },
          ]}
        />
      </DocsSection>

      <DocsSection id="best-practices" title="Before You Ship This">
        <dl className="max-w-[80ch] divide-y divide-border/50 border-y border-border/50">
          {[
            {
              title: "Keep the key out of the repo",
              description:
                "Environment variable or secrets vault, never a literal. Rotate with POST /keys/[id]/rotate, which invalidates the old secret in the same call while keeping the key's id and scopes.",
            },
            {
              title: "Read X-RateLimit-Remaining, not the 429",
              description:
                "Slowing down at 20 remaining costs nothing. Discovering the limit by hitting it costs you the request and a Retry-After wait. The header is on Bearer scan responses; if you are calling with a session cookie there is nothing to read, so track your own count.",
            },
            {
              title: "Validate the target before you send it",
              description:
                "The server rejects localhost and private ranges with a 400, but a client-side check turns that round trip into a local error.",
            },
            {
              title: "Retry 5xx, respect 429",
              description:
                "Exponential backoff on 500, 502, and 503. On 429 wait exactly what Retry-After says; backing off faster does not help.",
            },
            {
              title: "Cache by finding id",
              description:
                "Check ids are stable across scans and releases. GET /api/v3/finding-types gives you the whole catalogue in one unauthenticated call.",
            },
            {
              title: "Poll the status, use webhooks for alerts",
              description:
                "Poll GET /scan/status/{id} (no quota cost, every 2 to 5 s, stop at the scan timeout); use webhooks for completed-scan alerts. Webhooks do not fire for failed, cancelled or timed-out scans.",
            },
          ].map((practice) => (
            <div key={practice.title} className="py-3">
              <dt className="text-sm font-medium text-foreground">
                {practice.title}
              </dt>
              <dd className="mt-1 text-sm leading-relaxed text-muted-foreground">
                {practice.description}
              </dd>
            </div>
          ))}
        </dl>
      </DocsSection>

      <DocsSection
        id="moved-to-internal"
        title="Moved to Internal, Unsupported"
      >
        <p className="max-w-[68ch] text-sm leading-relaxed text-muted-foreground">
          Everything the web app calls for itself, such as sign-in, API keys,
          domains, webhooks, teams, billing and settings, lives under{" "}
          <InlineCode>/api/internal</InlineCode>. Those routes carry no
          contract: they can change shape or disappear in any release without a
          notice. Manage those things in the app. If you need one of them as a
          public endpoint, ask on the issue tracker.
        </p>
      </DocsSection>
    </div>
  );
}
