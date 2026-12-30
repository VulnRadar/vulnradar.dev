import type { ReactNode } from "react";
import Link from "next/link";

import { InlineCode } from "@/components/docs/docs-code-block";
import type {
  Endpoint,
  EndpointError,
  EndpointNote,
  EndpointParam,
} from "@/components/docs/docs-types";
import { apiPath } from "@/lib/api/api-path";
import { buildExample, operationSlug, resolveRef } from "@/lib/api/playground";
import { OP_NAMES, type OpName } from "@/lib/api/v4/types";
import { PLANS } from "@/lib/billing/catalog";
import { DEMO_SCAN_LIMIT, SCANNING } from "@/lib/config/constants";
import CLIENT_VERSIONS from "@/lib/api/client-versions.json";
import { ALL_CATEGORIES } from "@/lib/scanner/types";
import { FAILURE_KINDS } from "@/lib/scanner/failure-kinds";
import { allCheckDefs, getCategoryCounts } from "@/lib/scanner/registry";
import { FINDING_EXAMPLE_ID } from "./finding-fields";

/**
 * The cards on /docs/api, built from the v4 OpenAPI document so the paths,
 * methods, parameters, bodies, status codes and the auth line cannot drift from
 * what /api/v4/openapi.json serves. What the document cannot say is written
 * here, keyed by operationId: an example answer per operation and the notes a
 * reader needs. tests/app/docs/api-reference.test.ts walks both directions, so
 * an operation with no card, a card with no operation, and an example that
 * does not validate against its schema all fail.
 */

/* The slice of an OpenAPI document this page reads. */
export interface SchemaNode {
  $ref?: string;
  type?: string | string[];
  enum?: unknown[];
  items?: SchemaNode;
  properties?: Record<string, SchemaNode>;
  required?: string[];
  description?: string;
  default?: unknown;
  oneOf?: SchemaNode[];
  allOf?: SchemaNode[];
}

interface ParamNode {
  $ref?: string;
  name: string;
  in: string;
  required?: boolean;
  schema?: SchemaNode;
  description?: string;
}

interface OperationNode {
  operationId: string;
  summary: string;
  description: string;
  parameters?: ParamNode[];
  requestBody?: { content?: Record<string, { schema?: SchemaNode }> };
  responses: Record<string, { $ref?: string; description?: string }>;
  security?: Record<string, string[]>[];
}

interface PathItemNode {
  parameters?: ParamNode[];
  servers?: { url: string }[];
  [method: string]: unknown;
}

export interface OpenApiDocument {
  paths: Record<string, PathItemNode>;
  components: { schemas: Record<string, SchemaNode> };
}

const METHODS = ["get", "post", "put", "patch", "delete"] as const;

/**
 * One entry of the page's own list: the anchor a card keeps and the operation
 * it describes, in page order. The list lives in page.tsx, because the anchors
 * are what other guides link to and the page is where they are kept.
 */
export interface CardLayout {
  id: string;
  operationId: string;
}

export interface ReferenceEndpoint extends Endpoint {
  operationId: string;
  /** Set for the operations v4 owns, so the "differs from v3" note has a row to read. */
  op?: OpName;
}

const FREE = PLANS.find((plan) => plan.id === "free")!.limits;

const SCAN_ID = "9f2c1a7e4b8d4c3a8e1f5a6b7c8d9e0f";
const SECOND_SCAN_ID = "3b7e5d1a9c2f4e6a8d0b1c3e5f7a9b2d";

const QUOTA = `{
    "scans": { "limit": ${FREE.dailyScans}, "used": 1, "remaining": ${FREE.dailyScans - 1}, "resetsAt": "2026-12-09T00:00:00.000Z" },
    "requests": { "limit": ${FREE.apiRequestsPerDay}, "used": 1, "remaining": ${FREE.apiRequestsPerDay - 1}, "resetsAt": "2026-12-09T09:30:00.000Z" }
  }`;

/** A trimmed finding as a scan returns it: see "The finding object" for all of them. */
const DOMAIN_EXAMPLE = `{
  "id": 7,
  "domain": "example.com",
  "status": "pending",
  "owned": true,
  "usableForScanning": false,
  "verificationRecordName": "_vulnradar-verify.example.com",
  "verificationRecordValue": "vulnradar-verify=4f1c...",
  "verifiedAt": null,
  "lastCheckedAt": null,
  "lastCheckError": null,
  "createdAt": "2026-12-20T17:20:00.000Z"
}`;

const SCHEDULE_EXAMPLE = `{
  "id": 42,
  "url": "https://example.com",
  "active": true,
  "frequency": "daily",
  "preferredHourUtc": 9,
  "preferredDayOfWeek": 1,
  "preferredDayOfMonth": 1,
  "isPublic": true,
  "mode": "quick",
  "scanners": null,
  "portScan": false,
  "captureScreenshot": false,
  "keepLatestOnly": true,
  "aiReview": false,
  "owned": true,
  "lastRunAt": "2026-12-25T09:00:12.000Z",
  "nextRunAt": "2026-12-26T09:00:12.000Z",
  "lastOutcome": "scanned",
  "lastOutcomeReason": null,
  "createdAt": "2026-12-20T17:20:00.000Z"
}`;

const WEBHOOK_EXAMPLE = `{
  "id": 7,
  "type": "generic",
  "urlHost": "example.com",
  "active": true,
  "name": "Deploy bot",
  "events": ["scan.completed", "scan.regressed"],
  "minSeverity": "high",
  "owned": true,
  "consecutiveFailures": 0,
  "lastFailureAt": null,
  "pausedBySystem": false,
  "createdAt": "2026-12-26T09:00:00.000Z"
}`;

const BADGE_EXAMPLE = `{
  "token": "9d2f6b1c",
  "url": "https://example.com/",
  "scope": "user",
  "options": {
    "v": 1,
    "label": "secured",
    "parts": ["grade", "date"],
    "date": "short",
    "style": "classic",
    "size": "default",
    "theme": "dark"
  },
  "preset": "grade-date",
  "imageUrl": "https://vulnradar.dev/api/badge/9d2f6b1c",
  "reportUrl": "https://vulnradar.dev/shared/9d2f6b1c",
  "createdAt": "2026-12-25T17:20:00.000Z"
}`;

const FINDING = `{
        "id": "${FINDING_EXAMPLE_ID}",
        "title": "Missing HTTP Strict Transport Security (HSTS)",
        "severity": "medium",
        "category": "headers",
        "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
        "fixSteps": ["Add Strict-Transport-Security to every HTTPS response."]
      }`;

function scanResult(extra = ""): string {
  return `{
    "id": "${SCAN_ID}",
    "url": "https://example.com",
    "scannedAt": "2026-12-08T10:14:03.000Z",
    "duration": 2841,
    "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
    "findings": [
      ${FINDING}
    ],
    "siteGrade": "B",
    "outcome": "complete"${extra}
  }`;
}

const CATEGORY_LIST = ALL_CATEGORIES.join(", ");
const FAILURE_KIND_LIST = FAILURE_KINDS.join(", ");

/** Every protocol POST /scan accepts. tests/app/docs/api-reference.test.ts checks it against execute-scan.ts. */
export const SCAN_PROTOCOLS = [
  "http",
  "https",
  "ws",
  "wss",
  "ftp",
  "ftps",
  "ssh",
  "sftp",
  "smtp",
  "smtps",
  "imap",
  "imaps",
  "pop3",
  "pop3s",
  "mongodb",
] as const;

const LINK =
  "text-primary underline underline-offset-2 hover:decoration-primary decoration-primary/40";

const info = (body: ReactNode): EndpointNote => ({ tone: "info", body });
const warning = (body: ReactNode): EndpointNote => ({ tone: "warning", body });

interface Overlay {
  /** A request example, where the schema's smallest valid body is not the one to show. */
  request?: string;
  response: string;
  /** Capped at five by the card. */
  notes?: EndpointNote[];
}

function planLimitsExample(): string {
  const pro = PLANS.find((plan) => plan.id === "pro")!;
  return JSON.stringify({ plans: { pro: pro.limits } }, null, 2);
}

function findingTypesExample(): string {
  const counts = getCategoryCounts();
  const categories = Object.fromEntries(Object.entries(counts).slice(0, 3));
  const data = allCheckDefs.slice(0, 2).map((check) => ({
    id: check.id,
    type: check.type,
    title: check.title,
    category: check.category,
    severity: check.severity,
    description: check.description,
  }));
  return JSON.stringify(
    {
      success: true,
      count: allCheckDefs.length,
      categories,
      data,
    },
    null,
    2,
  );
}

function buildOverlays(): Record<string, Overlay> {
  return {
    "scan.create": {
      request: `{
  "url": "example.com",
  "scanners": ["headers", "ssl", "dns"],
  "isPublic": false
}`,
      response: `{
  "id": "${SCAN_ID}",
  "status": "pending",
  "quota": ${QUOTA}
}`,
      notes: [
        info(
          <>
            The answer is a 202 that comes straight back, with the scan carrying
            on in the background. The <InlineCode>Location</InlineCode> header
            names the status URL to poll, and the finished scan sends its
            webhook and email when the job ends, not when this call returns.
          </>,
        ),
        info(
          <>
            <InlineCode>url</InlineCode> is a bare hostname (https:// is added),
            a full URL with one of the {SCAN_PROTOCOLS.length} protocols (
            {SCAN_PROTOCOLS.join(", ")}), or a public IPv4 address. An address
            skips the web checks, which need a hostname, and runs DNS, email and
            the port sweep. localhost and private ranges are refused.
          </>,
        ),
        info(
          <>
            <InlineCode>scanners</InlineCode> picks categories ({CATEGORY_LIST}
            ). Leave it out to run all {ALL_CATEGORIES.length}.{" "}
            <InlineCode>active-probes</InlineCode> is never in that default:
            name it, or one probe as <InlineCode>active-probes:xss</InlineCode>.
          </>,
        ),
        warning(
          <>
            <InlineCode>portScan</InlineCode> and{" "}
            <InlineCode>active-probes</InlineCode> send real requests at the
            target, so they need its domain verified on your account. Without
            that the call is a 403 with{" "}
            <InlineCode>DOMAIN_NOT_VERIFIED</InlineCode> before anything starts,
            and no scan is spent. Contact and comment forms really get
            submitted: up to 6 test messages per form in each scan.
          </>,
        ),
        info(
          <>
            Leave <InlineCode>isPublic</InlineCode> out and the scan follows
            your account&apos;s private-by-default setting. A request from the
            browser extension is private unless it sends{" "}
            <InlineCode>isPublic: true</InlineCode>.
          </>,
        ),
      ],
    },
    "scan.status": {
      response: `{
  "id": "${SCAN_ID}",
  "status": "completed",
  "currentCategory": null,
  "categoriesCompleted": 12,
  "categoriesTotal": 12,
  "elapsedMs": 2841,
  "outcome": "complete",
  "result": ${scanResult()}
}`,
      notes: [
        info(
          <>
            <InlineCode>status</InlineCode> is <InlineCode>pending</InlineCode>,{" "}
            <InlineCode>running</InlineCode>, <InlineCode>completed</InlineCode>{" "}
            or <InlineCode>failed</InlineCode>. While it runs, the answer
            carries progress and <InlineCode>partialFindings</InlineCode>, a
            list of <InlineCode>{"{ severity, title }"}</InlineCode> for what
            has been found so far. A running crawl also carries{" "}
            <InlineCode>crawlProgress</InlineCode>: the state of each page, and{" "}
            <InlineCode>firstResult</InlineCode> once a page has finished. A
            completed one carries <InlineCode>result</InlineCode>, the Scan
            resource.
          </>,
        ),
        info(
          <>
            A scan that could not run is still a 200. Its{" "}
            <InlineCode>status</InlineCode> is <InlineCode>failed</InlineCode>,{" "}
            <InlineCode>errorMessage</InlineCode> says why, and{" "}
            <InlineCode>failureKind</InlineCode> is one of {FAILURE_KIND_LIST}.
            Branch on the kind, not on the sentence.
          </>,
        ),
        info(
          <>
            <InlineCode>outcome</InlineCode> says whether the scan looked at
            what it was asked to: <InlineCode>complete</InlineCode>,{" "}
            <InlineCode>partial</InlineCode> (see{" "}
            <InlineCode>result.incomplete</InlineCode>),{" "}
            <InlineCode>blocked</InlineCode> or{" "}
            <InlineCode>unreachable</InlineCode>. Only{" "}
            <InlineCode>complete</InlineCode> makes a clean result a clean site.
          </>,
        ),
        info(
          <>
            A scan that runs past its time budget ({SCANNING.TIMEOUT_SECONDS}{" "}
            seconds for one page, {SCANNING.CRAWL_TIMEOUT_SECONDS} for a crawl,{" "}
            {SCANNING.BULK_TIMEOUT_SECONDS} for a bulk batch) is failed by the
            server with <InlineCode>timeout</InlineCode>, not left running.
            Polling costs nothing from your daily scans or the key&apos;s
            request budget.
          </>,
        ),
      ],
    },
    "scan.cancel": {
      response: `{
  "id": "${SCAN_ID}",
  "status": "failed",
  "failureKind": "cancelled"
}`,
      notes: [
        info(
          <>
            Only a scan that is still <InlineCode>pending</InlineCode> or{" "}
            <InlineCode>running</InlineCode> can be cancelled. A finished one is
            a 409 with <InlineCode>SCAN_NOT_CANCELLABLE</InlineCode>: read its
            result instead.
          </>,
        ),
      ],
    },
    "scan.createAuthenticated": {
      request: `{
  "url": "https://example.com/account",
  "auth": {
    "method": "form",
    "username": "scanner",
    "password": "a-throwaway-password"
  }
}`,
      response: `{
  "id": "${SCAN_ID}",
  "url": "https://example.com/account",
  "scannedAt": "2026-12-08T10:14:03.000Z",
  "duration": 6120,
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "findings": [
    ${FINDING}
  ],
  "authenticated": true,
  "outcome": "complete",
  "persisted": true
}`,
      notes: [
        warning(
          <>
            Use a throwaway account on a site you own. The login details stay in
            memory for the length of the call and are never written to a table,
            a log line or an audit record, but they travel in this request.
          </>,
        ),
        info(
          <>
            This call waits for the result, so it answers 200 with the finished
            scan and there is nothing to poll.{" "}
            <InlineCode>persisted</InlineCode> says whether it was saved;{" "}
            <InlineCode>id</InlineCode> is null when it was not.
          </>,
        ),
        info(
          <>
            <InlineCode>auth.method</InlineCode> is{" "}
            <InlineCode>form</InlineCode> (username and password),{" "}
            <InlineCode>header</InlineCode> (a header sent with every
            same-origin request) or <InlineCode>cookie</InlineCode> (a list of
            name and value pairs). Cookies and headers are dropped on any
            redirect to another origin.
          </>,
        ),
        info(
          <>
            A login that did not work is a 422 with{" "}
            <InlineCode>AUTH_FAILED</InlineCode>. A login that worked but left
            the page unreachable is a 502.
          </>,
        ),
      ],
    },
    "scan.createBulk": {
      request: `{
  "urls": ["https://example.com", "https://example.org", "not a url"]
}`,
      response: `{
  "submitted": 3,
  "queued": 2,
  "failed": 1,
  "skipped": 0,
  "results": [
    { "url": "https://example.com", "success": true, "id": "${SCAN_ID}", "status": "pending" },
    { "url": "https://example.org", "success": true, "id": "${SECOND_SCAN_ID}", "status": "pending" },
    { "url": "not a url", "success": false, "error": "Not a URL this scanner can scan.", "code": "INVALID_REQUEST" }
  ]
}`,
      notes: [
        info(
          <>
            Every entry gets a row in <InlineCode>results</InlineCode>, in the
            order sent: queued with its scan id, or refused with a code. Poll
            each queued <InlineCode>id</InlineCode> as you would one from{" "}
            <InlineCode>POST /scan</InlineCode>. Each URL spends one daily scan.
          </>,
        ),
        info(
          <>
            Bulk ignores <InlineCode>scanners</InlineCode>,{" "}
            <InlineCode>portScan</InlineCode> and{" "}
            <InlineCode>captureScreenshot</InlineCode>. Use{" "}
            <InlineCode>POST /scan</InlineCode> per URL for those.
          </>,
        ),
        info(
          <>
            URLs not started within {SCANNING.BULK_TIMEOUT_SECONDS} seconds fail
            with <InlineCode>failureKind</InlineCode>{" "}
            <InlineCode>not_run</InlineCode>. Their daily scan is already spent.
          </>,
        ),
        info(
          <>
            One request takes up to {SCANNING.MAX_URLS_IN_BULK} URLs, and your
            plan caps it lower: <InlineCode>bulkScanUrls</InlineCode> on{" "}
            <InlineCode>GET /auth/me</InlineCode> says by how much, with null
            for no cap. More than that is a 400.
          </>,
        ),
        info(
          <>
            URLs are normalised before they run, so a queued row&apos;s{" "}
            <InlineCode>url</InlineCode> is the canonical address and can differ
            from the one you sent, while a refused row echoes yours.{" "}
            <InlineCode>isPublic</InlineCode> and{" "}
            <InlineCode>teamIds</InlineCode> apply to the whole batch, and{" "}
            <InlineCode>skipped</InlineCode> counts URLs your remaining daily
            scans did not cover.
          </>,
        ),
      ],
    },
    "scan.createCrawl": {
      request: `{
  "url": "https://example.com",
  "urls": ["https://example.com/", "https://example.com/pricing"]
}`,
      response: `{
  "id": "${SCAN_ID}",
  "status": "pending",
  "quota": ${QUOTA}
}`,
      notes: [
        info(
          <>
            Leave <InlineCode>urls</InlineCode> out and the crawler picks the
            pages. Send the ones you want and it scans only those, up to your
            plan&apos;s crawl page limit; more is a 403 with{" "}
            <InlineCode>CRAWL_PAGE_LIMIT</InlineCode>. Each page spent is one
            daily scan.
          </>,
        ),
        info(
          <>
            The finished scan has a <InlineCode>crawl</InlineCode> block with a
            row per page, and a finding seen on several pages is reported once
            with <InlineCode>affectedPages</InlineCode>. A crawl is held to{" "}
            {SCANNING.CRAWL_TIMEOUT_SECONDS} seconds.
          </>,
        ),
        info(
          <>
            DNS, TLS, email and reputation are checked once for the host and
            reported on the crawl&apos;s own scan. The pages it saves to history
            have <InlineCode>crawlPage</InlineCode> set, hold page checks only,
            and have no <InlineCode>siteGrade</InlineCode> or{" "}
            <InlineCode>dangerScore</InlineCode>.
          </>,
        ),
        info(
          <>
            Send <InlineCode>auth</InlineCode> (the same object as on{" "}
            <InlineCode>POST /scan/authenticated</InlineCode>) to crawl behind a
            login. A login that failed is a 422.
          </>,
        ),
      ],
    },
    "scan.discoverCrawl": {
      request: `{
  "url": "https://example.com"
}`,
      response: `{
  "urls": ["https://example.com/", "https://example.com/pricing", "https://example.com/docs"]
}`,
      notes: [
        info(
          <>
            It lists same-host links without scanning any of them, so it costs
            no daily scan. Pass the ones you want to{" "}
            <InlineCode>POST /scan/crawl</InlineCode> as{" "}
            <InlineCode>urls</InlineCode>. Discovery stays on the hostname you
            gave and follows http and https only.
          </>,
        ),
      ],
    },
    "scan.discover": {
      request: `{
  "url": "https://www.example.com",
  "progressToken": "discover-1"
}`,
      response: `{
  "domain": "example.com",
  "subdomains": [
    { "host": "www.example.com", "source": "certificate-transparency", "reachable": true },
    { "host": "staging.example.com", "source": "dns", "reachable": false }
  ],
  "total": 2,
  "reachable": 1,
  "cached": false
}`,
      notes: [
        info(
          <>
            The input is reduced to its registrable domain, and the results
            cover the whole root, not the host you typed.
          </>,
        ),
        info(
          <>
            The call waits until discovery ends. Send a{" "}
            <InlineCode>progressToken</InlineCode> of your own choosing and poll{" "}
            <InlineCode>
              GET /scan/discover/progress/&#123;progressToken&#125;
            </InlineCode>{" "}
            meanwhile. Answers are cached per domain for 4 hours;{" "}
            <InlineCode>forceRefresh</InlineCode> searches again.
          </>,
        ),
      ],
    },
    "scan.discoverProgress": {
      response: `{
  "stage": "dns_resolution",
  "stageIndex": 3,
  "stagesTotal": 6
}`,
      notes: [
        info(
          <>
            An unknown token answers <InlineCode>queued</InlineCode>, so a poll
            that starts early looks the same as a typo. Progress lives in memory
            on the instance running the discovery and is dropped soon after it
            ends: the POST&apos;s own answer is the result.
          </>,
        ),
      ],
    },
    "scan.verify": {
      request: `{
  "scanId": "${SCAN_ID}"
}`,
      response: `{
  "findings": [
    {
      "id": "${FINDING_EXAMPLE_ID}",
      "title": "Missing HTTP Strict Transport Security (HSTS)",
      "severity": "medium",
      "category": "headers",
      "aiVerdict": "confirmed",
      "aiConfidence": 91,
      "aiReason": "The response sets no Strict-Transport-Security header over HTTPS."
    }
  ],
  "ai": { "configured": true, "verdicts": 1, "attempted": 1 }
}`,
      notes: [
        info(
          <>
            <InlineCode>ai</InlineCode> says whether the AI pass really ran.{" "}
            <InlineCode>verdicts: 0</InlineCode> next to{" "}
            <InlineCode>attempted: 1</InlineCode> means nothing was judged, not
            that everything was cleared. <InlineCode>rateLimited</InlineCode>{" "}
            and <InlineCode>budgetExhausted</InlineCode> appear when the pass
            stopped early.
          </>,
        ),
        info(
          <>
            It uses your AI allowance unless the account has its own provider
            key, and shares its rate limit with{" "}
            <InlineCode>POST /scan/verify-batch</InlineCode>. It is slow, so
            give your client a generous timeout. See{" "}
            <Link href="/docs/ai" className={LINK}>
              AI features
            </Link>
            .
          </>,
        ),
      ],
    },
    "scan.verifyBatch": {
      request: `{
  "url": "https://example.com",
  "findings": [
    {
      "id": "${FINDING_EXAMPLE_ID}",
      "title": "Missing HTTP Strict Transport Security (HSTS)",
      "severity": "medium",
      "category": "headers",
      "evidence": "Header 'Strict-Transport-Security' is not present in the response."
    }
  ]
}`,
      response: `{
  "findings": [
    {
      "id": "${FINDING_EXAMPLE_ID}",
      "title": "Missing HTTP Strict Transport Security (HSTS)",
      "severity": "medium",
      "category": "headers",
      "evidence": "Header 'Strict-Transport-Security' is not present in the response.",
      "aiVerdict": "confirmed",
      "aiConfidence": 91,
      "aiReason": "The response sets no Strict-Transport-Security header over HTTPS."
    }
  ],
  "ai": { "configured": true, "verdicts": 1, "attempted": 1 }
}`,
      notes: [
        info(
          <>
            Nothing is saved. Every element of <InlineCode>findings</InlineCode>{" "}
            must be an object whose <InlineCode>id</InlineCode> is a non-empty
            string of at most 200 characters, and whose{" "}
            <InlineCode>title</InlineCode>, <InlineCode>category</InlineCode>,{" "}
            <InlineCode>severity</InlineCode> and{" "}
            <InlineCode>evidence</InlineCode> are strings when present. Anything
            else is a 400 that names the first bad element in{" "}
            <InlineCode>details.index</InlineCode>.
          </>,
        ),
        info(
          <>
            A pass the AI allowance stopped partway is a 200 with{" "}
            <InlineCode>ai.budgetExhausted</InlineCode>; one stopped before any
            verdict is a 429.
          </>,
        ),
      ],
    },
    "scan.reputation": {
      response: `{
  "known": true,
  "host": "example.com",
  "dangerScore": 3.2,
  "verdict": "caution",
  "severityCounts": { "critical": 0, "high": 0, "medium": 2, "low": 1, "info": 4 },
  "lastScannedAt": "2026-12-08T10:14:03.000Z",
  "scanId": "${SCAN_ID}",
  "matchType": "host",
  "scannedUrl": null
}`,
      notes: [
        info(
          <>
            A host nobody has scanned answers 200 with{" "}
            <InlineCode>known: false</InlineCode> and nulls, not a 404. A
            host-level answer never echoes the URL someone else scanned.
          </>,
        ),
      ],
    },
    "history.list": {
      response: `{
  "scans": [
    {
      "id": "${SCAN_ID}",
      "url": "https://example.com",
      "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
      "findingsCount": 1,
      "duration": 2841,
      "scannedAt": "2026-12-08T10:14:03.000Z",
      "source": "api",
      "status": "completed",
      "errorMessage": null,
      "incomplete": false,
      "tags": [{ "tag": "production", "source": "user" }],
      "targetType": "website",
      "crawlPage": false
    }
  ],
  "total": 14,
  "matched": 14,
  "q": null,
  "tag": null,
  "limit": 20,
  "offset": 0,
  "maxLimit": 100,
  "truncated": false,
  "type": null
}`,
      notes: [
        info(
          <>
            Every key is camelCase. <InlineCode>tags</InlineCode> is a list of{" "}
            <InlineCode>{"{ tag, source }"}</InlineCode>, where the source is{" "}
            <InlineCode>auto</InlineCode> or <InlineCode>user</InlineCode>.{" "}
            <InlineCode>limit</InlineCode> is clamped to{" "}
            <InlineCode>maxLimit</InlineCode>, the deployment&apos;s largest
            page, and <InlineCode>truncated</InlineCode> says there is more.
          </>,
        ),
        info(
          <>
            A row with <InlineCode>incomplete: true</InlineCode> is a scan that
            did not check everything, so a zero in{" "}
            <InlineCode>findingsCount</InlineCode> on it is not a clean result.
          </>,
        ),
        info(
          <>
            Reading history costs one request from the key&apos;s budget, and a
            spent budget is a 429 with <InlineCode>Retry-After</InlineCode>,
            like any other call.
          </>,
        ),
      ],
    },
    "history.get": {
      response: scanResult(`,
    "tags": [{ "tag": "production", "source": "user" }],
    "notes": "Fixed in the next deploy.",
    "isPublic": false,
    "teamIds": []`),
      notes: [
        info(
          <>
            It is the Scan resource plus the fields only the history read
            carries: <InlineCode>notes</InlineCode>,{" "}
            <InlineCode>isPublic</InlineCode> and{" "}
            <InlineCode>teamIds</InlineCode>. The owner, or a member of a team
            the scan is shared with, can read it.
          </>,
        ),
        info(
          <>
            A scan&apos;s <InlineCode>screenshot</InlineCode> is a reference
            (size and capture time), not the image.
          </>,
        ),
      ],
    },
    "history.update": {
      request: `{
  "notes": "Fixed in the next deploy.",
  "isPublic": false,
  "teamIds": []
}`,
      response: `{
  "notes": "Fixed in the next deploy.",
  "isPublic": false,
  "teamIds": []
}`,
      notes: [
        info(
          <>
            Send only the fields to change. A field left out is kept, and a body
            with none of them is a 400.
          </>,
        ),
        warning(
          <>
            <InlineCode>isPublic: false</InlineCode> revokes the share link at
            once, and <InlineCode>teamIds</InlineCode> is the complete set of
            teams, so <InlineCode>[]</InlineCode> unshares it. Only the owner
            may change visibility.
          </>,
        ),
      ],
    },
    "history.delete": {
      response: `{
  "success": true,
  "message": "Scan deleted."
}`,
      notes: [warning(<>Owner only, and it cannot be undone.</>)],
    },
    "history.clear": {
      response: `{
  "success": true,
  "message": "History cleared."
}`,
      notes: [
        warning(
          <>
            It deletes every one of your scans, not only the page{" "}
            <InlineCode>GET /history</InlineCode> returns, and it cannot be
            undone.
          </>,
        ),
      ],
    },
    "history.share": {
      response: `{
  "url": "https://vulnradar.dev/shared/<token>",
  "token": "<token>",
  "expiresAt": "2027-01-24T09:00:00.000Z",
  "publiclyListed": false
}`,
    },
    "history.compare": {
      response: `{
  "before": {
    "id": "9f8e7d6c5b4a39281706f5e4d3c2b1a0",
    "url": "https://example.com",
    "scannedAt": "2026-12-01T09:00:00.000Z",
    "findingsCount": 2,
    "incomplete": false
  },
  "after": {
    "id": "0a1b2c3d4e5f60718293a4b5c6d7e8f9",
    "url": "https://example.com",
    "scannedAt": "2026-12-08T10:14:03.000Z",
    "findingsCount": 1,
    "incomplete": false
  },
  "counts": { "added": 0, "removed": 1, "changed": 0, "unchanged": 1 },
  "added": [],
  "removed": [
    { "id": "hsts-missing--1a2b3c4d", "title": "Missing HSTS header", "severity": "medium" }
  ],
  "changed": [],
  "unchanged": [
    { "id": "csp-missing--1a2b3c4d", "title": "Missing Content-Security-Policy header", "severity": "medium" }
  ]
}`,
    },
    "history.screenshot": { response: '"The image itself, not JSON."' },
    "history.updateFinding": {
      response: `{
  "findingId": "hsts-missing--1a2b3c4d",
  "status": "fixed",
  "note": "Set in nginx on Monday",
  "assignee": null,
  "dueAt": null,
  "updatedAt": "2026-12-08T11:02:40.000Z"
}`,
    },
    "history.unshare": {
      response: `{
  "success": true,
  "message": "Share link removed."
}`,
    },
    "history.addTag": {
      response: `{
  "tags": [
    { "tag": "production", "source": "user" }
  ]
}`,
    },
    "history.removeTag": {
      response: `{
  "tags": [
    { "tag": "production", "source": "user" }
  ]
}`,
    },
    "schedules.list": {
      response: `{
  "schedules": [
    ${SCHEDULE_EXAMPLE}
  ]
}`,
    },
    "schedules.create": { response: SCHEDULE_EXAMPLE },
    "schedules.update": { response: SCHEDULE_EXAMPLE },
    "schedules.delete": {
      response: `{
  "success": true,
  "message": "Schedule deleted."
}`,
    },
    "domains.list": {
      response: `{
  "domains": [
    ${DOMAIN_EXAMPLE}
  ]
}`,
    },
    "domains.create": { response: DOMAIN_EXAMPLE },
    "domains.verify": {
      response: `{
  "verified": true,
  "status": "verified",
  "error": null
}`,
    },
    "webhooks.list": {
      response: `{
  "webhooks": [
    ${WEBHOOK_EXAMPLE}
  ]
}`,
    },
    "webhooks.create": {
      response: `{
  "id": 7,
  "type": "generic",
  "urlHost": "example.com",
  "active": true,
  "name": "Deploy bot",
  "events": ["scan.completed", "scan.regressed"],
  "minSeverity": "high",
  "owned": true,
  "consecutiveFailures": 0,
  "lastFailureAt": null,
  "pausedBySystem": false,
  "createdAt": "2026-12-26T09:00:00.000Z",
  "secret": "shown once, 64 characters"
}`,
    },
    "webhooks.update": { response: WEBHOOK_EXAMPLE },
    "webhooks.delete": {
      response: `{
  "success": true,
  "message": "Webhook deleted."
}`,
    },
    "webhooks.deliveries": {
      response: `{
  "deliveries": [
    {
      "id": 912,
      "event": "scan.completed",
      "httpStatus": 200,
      "attemptedAt": "2026-12-26T09:01:12.000Z"
    }
  ]
}`,
    },
    "badges.list": {
      response: `{
  "badges": [
    ${BADGE_EXAMPLE}
  ],
  "limit": 200,
  "truncated": false
}`,
    },
    "badges.create": {
      response: BADGE_EXAMPLE,
      notes: [
        info(
          <>
            Embed <InlineCode>imageUrl</InlineCode> and link it to{" "}
            <InlineCode>reportUrl</InlineCode>. The badge follows your newest
            public scan of the site: with only private scans it has nothing to
            show.
          </>,
        ),
      ],
    },
    "badges.update": { response: BADGE_EXAMPLE },
    "badges.revoke": {
      response: `{
  "success": true,
  "message": "Badge turned off."
}`,
      notes: [
        warning(
          <>
            Every page that embeds it shows an expired badge from then on, and
            making the badge again gives it a new address.
          </>,
        ),
      ],
    },
    "history.report": {
      response: `{
  "url": "https://example.com",
  "scannedAt": "2026-12-08T10:14:03.000Z",
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "findings": [
    ${FINDING}
  ]
}`,
      notes: [
        info(
          <>
            The answer is the file itself, in the format&apos;s own media type.
            The example is the <InlineCode>json</InlineCode> format. A scan that
            has not completed is a 409. See{" "}
            <Link href="/docs/reports" className={LINK}>
              Reports and compliance
            </Link>{" "}
            for what is in each format.
          </>,
        ),
        info(
          <>
            <InlineCode>includeSuppressed</InlineCode> brings back findings you
            marked a false positive, and <InlineCode>summary</InlineCode> always
            counts the findings actually returned.{" "}
            <InlineCode>applyTriage</InlineCode> marks accepted-risk and
            won&apos;t-fix findings as SARIF suppressions, which GitHub code
            scanning reads as dismissed. It changes what a CI gate counts.
          </>,
        ),
      ],
    },
    "history.summarize": {
      response: `{
  "success": true,
  "summary": "The site is mostly in good shape. One medium finding: it does not send an HSTS header, so a visitor can be moved to plain HTTP on first contact."
}`,
      notes: [
        info(
          <>
            It writes the summary onto the scan. Once one exists, a plain call
            returns it with <InlineCode>cached: true</InlineCode> and makes no
            AI call; <InlineCode>regenerate=true</InlineCode> replaces it.
          </>,
        ),
        info(
          <>
            A 409 means the account&apos;s saved AI provider key cannot be read,
            and a 502 means the provider returned nothing usable.
          </>,
        ),
      ],
    },
    "auth.me": {
      response: `{
  "userId": 42,
  "email": "dev@localhost",
  "name": "Dev",
  "plan": "free",
  "role": "user",
  "totpEnabled": false,
  "twoFactorMethod": null,
  "avatarUrl": null,
  "scansPrivateByDefault": true,
  "bulkScanUrls": ${FREE.bulkScanUrls},
  "key": { "id": 7, "name": "CI", "scopes": ["scan:read", "scan:write"] },
  "quota": ${QUOTA}
}`,
      notes: [
        info(
          <>
            Run it first. It does not spend the key&apos;s request budget, so it
            is the cheap way to check a key and read its{" "}
            <InlineCode>scopes</InlineCode>. A session cookie alone is a 401.
          </>,
        ),
        info(
          <>
            <InlineCode>null</InlineCode> in <InlineCode>limit</InlineCode>,{" "}
            <InlineCode>remaining</InlineCode> or{" "}
            <InlineCode>bulkScanUrls</InlineCode> means unlimited.{" "}
            <InlineCode>quota</InlineCode> is left out when it could not be
            read, and the figures can lag a moment behind. This call is limited
            per key, and a 429 here is that limit, never a sign the key stopped
            working.
          </>,
        ),
      ],
    },
    "planLimits.list": {
      response: planLimitsExample(),
      notes: [
        info(
          <>
            No key needed. The example is cut to one plan.{" "}
            <InlineCode>null</InlineCode> means unlimited and{" "}
            <InlineCode>0</InlineCode> means the plan does not include it. For
            what your own account has left, read <InlineCode>quota</InlineCode>{" "}
            from <InlineCode>GET /auth/me</InlineCode>.
          </>,
        ),
      ],
    },
    "findingTypes.list": {
      response: findingTypesExample(),
      notes: [
        info(
          <>
            Read <InlineCode>count</InlineCode> from the answer instead of
            typing a number. The example is cut to two entries. Entries for live
            probes carry <InlineCode>idPrefix</InlineCode>, and a write-up no
            scan reports under its own id carries{" "}
            <InlineCode>emitted: false</InlineCode> and{" "}
            <InlineCode>emittedAs</InlineCode>.
          </>,
        ),
        info(
          <>
            Split a finding&apos;s id on the last <InlineCode>--</InlineCode> to
            get the check id this list holds. The same answer is served at the
            v3 address until v3 is retired.
          </>,
        ),
      ],
    },
    "demoScan.create": {
      request: `{
  "url": "https://example.com"
}`,
      response: `{
  "url": "https://example.com",
  "scannedAt": "2026-12-08T10:14:03.000Z",
  "duration": 1930,
  "findings": [
    ${FINDING}
  ],
  "summary": { "critical": 0, "high": 0, "medium": 1, "low": 0, "info": 0, "total": 1 },
  "remaining": ${DEMO_SCAN_LIMIT - 1},
  "limit": ${DEMO_SCAN_LIMIT}
}`,
      notes: [
        info(
          <>
            The landing page&apos;s scan. Nothing is stored and the answer comes
            in the response, so there is no id to poll. The budget is small and
            per visitor: <InlineCode>remaining</InlineCode> and{" "}
            <InlineCode>limit</InlineCode> say how much is left. A target that
            could not be fetched is a 422.
          </>,
        ),
      ],
    },
    "openapi.get": {
      response: `{
  "openapi": "3.1.0",
  "info": { "title": "VulnRadar API", "version": "4.0.0" },
  "servers": [{ "url": "${apiPath("")}" }],
  "paths": {}
}`,
      notes: [
        info(
          <>
            The answer is cut short here. It is the document this page is built
            from, and the one to import into Postman, Insomnia or Bruno.
          </>,
        ),
      ],
    },
    "health.ready": {
      response: `{ "status": "ok" }`,
      notes: [
        info(
          <>
            200 when the database answers and its schema is ready, 503 when it
            is not, so an orchestrator can act on the status alone. This address
            is permanent: it keeps answering whatever API version is current.
          </>,
        ),
      ],
    },
    "apiHealth.get": {
      response: `{
  "status": "ok",
  "api": { "current": "v4", "supported": ["v3", "v4"], "deprecated": [] },
  "clients": ${JSON.stringify(CLIENT_VERSIONS, null, 2).replace(/\n/g, "\n  ")}
}`,
      notes: [
        info(
          <>
            For a client deciding whether to warn its user: which versions this
            server speaks, when a deprecated one retires, and the current and
            minimum release of each first-party client. It never tells a client
            to switch versions. This address is permanent.
          </>,
        ),
      ],
    },
  };
}

/** Short wording for a response the document shares between operations. */
export const SHARED_ERRORS: Record<string, string> = {
  "400":
    "The request is not valid: INVALID_REQUEST, or INVALID_ID for a path id that is not 32 hex characters.",
  "401":
    "No key (UNAUTHENTICATED), or one that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). A key used from a network it is not bound to is a 401, never a 403.",
  "403":
    "The key lacks the scope this call needs (SCOPE_MISSING), the account has terms to accept (TERMS_ACCEPTANCE_REQUIRED), or the target is refused (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).",
  "404":
    "SCAN_NOT_FOUND: no such scan, or not one this key may see. The two look the same on purpose.",
  "429":
    "A limit was reached. code says which: DAILY_LIMIT, API_QUOTA_EXCEEDED, CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT or RATE_LIMITED. Reads answer it too, with the same Retry-After: wait that long.",
  "500":
    "INTERNAL_ERROR. Retry a few times on a growing delay, and quote the requestId if it keeps failing.",
  "503":
    "SERVICE_PAUSED or SERVICE_UNAVAILABLE: maintenance, scanning switched off, or a dependency down. Wait for Retry-After.",
};

function stripBackticks(text: string): string {
  return text.replaceAll("\u0060", "");
}

function typeLabel(schema: SchemaNode | undefined): string {
  if (!schema) return "any";
  if (schema.$ref) return "object";
  if (schema.enum) return schema.enum.map(String).join(" | ");
  if (schema.oneOf) return "object";
  const types = Array.isArray(schema.type)
    ? schema.type.filter((t) => t !== "null")
    : [schema.type ?? "any"];
  const base = types.join(" or ");
  if (base === "array") return `${typeLabel(schema.items)}[]`;
  return base;
}

function toParam(
  name: string,
  schema: SchemaNode | undefined,
  description: string | undefined,
  required: boolean,
): EndpointParam {
  return {
    name,
    type: typeLabel(schema),
    required,
    description: description ? stripBackticks(description) : "",
    ...(schema?.default !== undefined
      ? { default: JSON.stringify(schema.default) }
      : {}),
  };
}

function authLine(security: OperationNode["security"]): ReactNode {
  if (!security || security.length === 0) {
    return "None. Anyone can call it.";
  }
  const key = security.find((alt) => "apiKey" in alt);
  const scopes = key?.apiKey ?? [];
  const session = security.some((alt) => "cookieAuth" in alt);
  const keyPart =
    scopes.length === 0 ? (
      "An API key with any scope"
    ) : (
      <>
        An API key with <InlineCode>{scopes.join(", ")}</InlineCode>
      </>
    );
  return session ? <>{keyPart}, or a signed-in session</> : keyPart;
}

/** The path a request is made to: the document's own server is /api/v4, a permanent URL names its own. */
function displayPath(path: string, item: PathItemNode): string {
  const server = item.servers?.[0]?.url;
  if (!server) return path;
  return `${server === "/" ? "" : server.replace(/\/$/, "")}${path}`;
}

export function buildReference(
  doc: OpenApiDocument,
  layout: readonly CardLayout[],
): ReferenceEndpoint[] {
  const overlays = buildOverlays();
  const found = new Map<string, ReferenceEndpoint>();

  for (const [path, item] of Object.entries(doc.paths)) {
    const shared = (item.parameters ?? []).map((p) =>
      p.$ref ? (resolveRef(doc, p.$ref) as ParamNode) : p,
    );
    for (const method of METHODS) {
      const operation = item[method] as OperationNode | undefined;
      if (!operation) continue;

      const overlay = overlays[operation.operationId];
      if (!overlay) {
        throw new Error(`No example for ${operation.operationId}`);
      }

      const declared = [
        ...shared,
        ...(operation.parameters ?? []).map((p) =>
          p.$ref ? (resolveRef(doc, p.$ref) as ParamNode) : p,
        ),
      ];
      const toParams = (where: string) =>
        declared
          .filter((p) => p.in === where)
          .map((p) =>
            toParam(p.name, p.schema, p.description, p.required === true),
          );

      const schema =
        operation.requestBody?.content?.["application/json"]?.schema;
      let bodyParams: EndpointParam[] | undefined;
      let requestBody: string | undefined;
      if (schema) {
        const resolved = schema.$ref
          ? ((resolveRef(doc, schema.$ref) as SchemaNode) ?? schema)
          : schema;
        const required = new Set(resolved.required ?? []);
        bodyParams = Object.entries(resolved.properties ?? {}).map(
          ([name, prop]) =>
            toParam(name, prop, prop.description, required.has(name)),
        );
        requestBody =
          overlay.request ?? JSON.stringify(buildExample(doc, schema), null, 2);
      }

      const codes = Object.keys(operation.responses);
      const success = Math.min(
        ...codes.filter((c) => c.startsWith("2")).map(Number),
      );
      const errors: EndpointError[] = codes
        .filter((c) => Number(c) >= 400)
        .map((code) => {
          const answer = operation.responses[code];
          return {
            code: Number(code),
            description: answer.$ref
              ? (SHARED_ERRORS[code] ?? "")
              : stripBackticks(answer.description ?? ""),
          };
        });

      found.set(operation.operationId, {
        id: operationSlug(method, path),
        operationId: operation.operationId,
        op: (OP_NAMES as readonly string[]).includes(operation.operationId)
          ? (operation.operationId as OpName)
          : undefined,
        method: method.toUpperCase() as Endpoint["method"],
        path: displayPath(path, item),
        title: operation.summary,
        description: stripBackticks(operation.description),
        auth: authLine(operation.security),
        successStatus: success,
        requestBody,
        bodyParams,
        pathParams: toParams("path"),
        queryParams: toParams("query"),
        responseExample: overlay.response,
        errors,
        notes: overlay.notes,
      });
    }
  }

  const listed = new Set(layout.map((entry) => entry.operationId));
  for (const operationId of found.keys()) {
    if (!listed.has(operationId)) {
      throw new Error(`${operationId} has no place in the page's card list`);
    }
  }
  return layout.map(({ id, operationId }) => {
    const card = found.get(operationId);
    if (!card) {
      throw new Error(
        `${operationId} is in the card list but not the document`,
      );
    }
    // The anchor is the page's, and the playground's ?op= resolves it.
    return { ...card, id, tryIt: id };
  });
}

export function overlayIds(): string[] {
  return Object.keys(buildOverlays());
}
