import { REMEDIATION_STATUSES } from "@/lib/scanner/remediation";
import { APP_NAME, APP_VERSION } from "@/lib/config/constants";
import { CONFIG_SUBDOMAIN_CACHE_TTL_HOURS } from "@/lib/config/config-values";
import { WWW_AUTHENTICATE_BEARER } from "@/lib/api/error-envelope";
import { ALL_API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { FROZEN, V3_ADDRESSES } from "@/lib/api/frozen-paths";
import {
  BADGE_DATE_FORMATS,
  BADGE_LABELS,
  BADGE_PARTS,
  BADGE_PRESETS,
  BADGE_SIZES,
  BADGE_STYLES,
  BADGE_THEMES,
} from "@/lib/badge/options";
import { PREFIX, V4_ROUTES } from "@/lib/api/route-registry";
import { OPERATIONS } from "@/lib/api/v4/operations";
import { V4_SCHEMAS } from "@/lib/api/v4/schemas";
import type { OpName } from "@/lib/api/v4/types";
import { confidenceLabel } from "@/lib/scanner/confidence";
import { FREQUENCIES } from "@/lib/scanner/schedule-timing";
import { TARGET_TYPES } from "@/lib/scanner/target-type";
import { SEVERITY_ORDER } from "@/lib/config/client-constants";
import { WEBHOOK_NAME_MAX, WEBHOOK_TYPES } from "@/lib/webhooks/detect-type";
import { WEBHOOK_EVENTS } from "@/lib/webhooks/events";
import {
  API_QUALITY_STATUSES,
  API_QUALITY_VERSION,
  API_QUALITY_WEIGHTS,
  CAPPED_GRADE,
  GRADE_THRESHOLDS,
  MIN_CHECKED_ITEMS,
  NOT_ENOUGH_TO_GRADE,
} from "@/lib/scanner/api-quality/grade";

/**
 * The OpenAPI 3.1 description of API v4, served at /api/v4/openapi.json.
 *
 * Built from the same data the API runs on, so the two cannot drift apart:
 * every operation, its method, path and the key scope it needs come from
 * OPERATIONS (and through it V4_ROUTES, which middleware routes by), and the
 * response bodies are the JSON Schemas the adapter tests validate every v4
 * answer against (lib/api/v4/schemas). What is written by hand here is the
 * prose, the query parameters, and the request and response bodies of the
 * operations v4 passes through unchanged.
 *
 * Two operations are not under /api/v4: GET /api/health/ready and
 * GET /api/health keep their addresses for good, so each carries a path-level
 * `servers`.
 */

/**
 * The API contract revision, which is not the app release: an additive change
 * to v4 bumps its minor, and the app release travels as info["x-app-version"].
 */
export const V4_CONTRACT_REVISION = "4.1.0";

type Json = Record<string, unknown>;

const ref = (kind: string, name: string) => ({
  $ref: `#/components/${kind}/${name}`,
});
const schemaRef = (name: string) => ref("schemas", name);
const json = (schema: unknown) => ({
  content: { "application/json": { schema } },
});

/** A schema from lib/api/v4/schemas with prose and examples for the document. */
function annotated(schema: Json, notes: Record<string, Json>): Json {
  const properties = { ...(schema.properties as Record<string, Json>) };
  for (const [name, note] of Object.entries(notes)) {
    properties[name] = { ...properties[name], ...note };
  }
  return { ...schema, properties };
}

const ERROR_RESPONSES = {
  BadRequest: {
    description:
      "The request is malformed: unreadable JSON, a missing or invalid field (INVALID_REQUEST), or a path id that is not 32 hex characters (INVALID_ID).",
  },
  Unauthorized: {
    description:
      "No credential (UNAUTHENTICATED), or an API key that is unknown, revoked, expired or bound to another address (INVALID_API_KEY). All of those give the same answer, so a leaked key learns nothing from it.",
    headers: { "WWW-Authenticate": ref("headers", "WWW-Authenticate") },
  },
  Forbidden: {
    description:
      "The key lacks the scope this operation needs (SCOPE_MISSING), the account has terms to accept first (TERMS_ACCEPTANCE_REQUIRED), the request failed the CSRF check a session caller needs (CSRF_REJECTED), or the target is not allowed (BLOCKED, DOMAIN_NOT_VERIFIED, CRAWL_PAGE_LIMIT).",
  },
  NotFound: {
    description:
      "No such scan, or not one this caller may see. The two are one answer on purpose.",
  },
  RateLimited: {
    description:
      "A limit was reached. `code` says which: DAILY_LIMIT is the plan's daily scans and clears at the next 00:00 UTC, API_QUOTA_EXCEEDED is the key's request budget, and CONCURRENT_SCAN_LIMIT, TARGET_RATE_LIMIT, BULK_RATE_LIMIT and RATE_LIMITED clear on their own. Wait for Retry-After before trying again, and do not retry DAILY_LIMIT in a loop.",
    headers: {
      "Retry-After": ref("headers", "Retry-After"),
      "X-RateLimit-Limit": ref("headers", "X-RateLimit-Limit"),
      "X-RateLimit-Remaining": ref("headers", "X-RateLimit-Remaining"),
      "X-RateLimit-Used": ref("headers", "X-RateLimit-Used"),
      "X-RateLimit-Reset": ref("headers", "X-RateLimit-Reset"),
      "X-RateLimit-Policy": ref("headers", "X-RateLimit-Policy"),
    },
  },
  InternalError: {
    description:
      "Something failed on the server (INTERNAL_ERROR). Quote requestId when you report it.",
  },
  ServiceUnavailable: {
    description:
      "The service is paused for maintenance or has scanning switched off (SERVICE_PAUSED), or a dependency is down (SERVICE_UNAVAILABLE). Try again after Retry-After.",
    headers: { "Retry-After": ref("headers", "Retry-After") },
  },
} satisfies Record<string, Json>;

type ErrorResponse = keyof typeof ERROR_RESPONSES;

const STATUS_OF: Record<ErrorResponse, string> = {
  BadRequest: "400",
  Unauthorized: "401",
  Forbidden: "403",
  NotFound: "404",
  RateLimited: "429",
  InternalError: "500",
  ServiceUnavailable: "503",
};

/** An error answer that is not one of the shared ones, still the Error body. */
const errorAnswer = (description: string) => ({
  description,
  ...json(schemaRef("Error")),
});

interface OperationSpec {
  tags: string[];
  summary: string;
  description: string;
  parameters?: unknown[];
  requestBody?: Json;
  /** The success answers, by status. */
  success: Record<string, Json>;
  /** The shared error answers this operation can give. */
  errors: ErrorResponse[];
  /** Error answers particular to this operation, by status. */
  otherErrors?: Record<string, Json>;
}

/**
 * Who may call an operation, from the facts the API enforces: anonymous, any
 * valid key (auth.me), or a key with the operation's scope or the session.
 */
function securityOf(op: OpName): Json[] {
  const entry = OPERATIONS.find((o) => o.op === op)!;
  const bearer = V4_ROUTES.find((r) => r.template === entry.template)!.bearer;
  if (bearer === "none") return [];
  if (bearer === "required") return [{ apiKey: [] }];
  return [{ apiKey: entry.scope ? [entry.scope] : [] }, { cookieAuth: [] }];
}

function operation(op: OpName, spec: OperationSpec): Json {
  const responses: Json = { ...spec.success };
  for (const name of spec.errors)
    responses[STATUS_OF[name]] = ref("responses", name);
  Object.assign(responses, spec.otherErrors);
  responses["500"] = ref("responses", "InternalError");
  responses["503"] = ref("responses", "ServiceUnavailable");
  return {
    operationId: op,
    tags: spec.tags,
    summary: spec.summary,
    description: spec.description,
    security: securityOf(op),
    ...(spec.parameters ? { parameters: spec.parameters } : {}),
    ...(spec.requestBody
      ? { requestBody: { required: true, ...json(spec.requestBody) } }
      : {}),
    responses: Object.fromEntries(
      Object.entries(responses).sort(([a], [b]) => a.localeCompare(b)),
    ),
  };
}

const created = (description: string, schema: string) => ({
  "202": {
    description,
    headers: { Location: ref("headers", "Location") },
    ...json(schemaRef(schema)),
  },
});
const ok = (description: string, schema?: unknown) => ({
  "200": { description, ...(schema ? json(schema) : {}) },
});

const SCAN_ID_PATH = [ref("parameters", "ScanId")];

const SCAN_DESCRIPTION_TAIL =
  "Each page scanned counts against the plan's daily scans. Poll GET /scan/status/{id} with the id it returns.";

function paths(): Record<string, Json> {
  return {
    "/auth/me": {
      get: operation("auth.me", {
        tags: ["Account"],
        summary: "Identify the API key",
        description:
          "Who the key belongs to, the key itself and its scopes, and where the account stands on its daily scans and on the key's request budget. Any valid key may call it, and it does not spend the request budget, so it is the check to run before anything else. The quota figures are cached briefly per key and can lag a moment behind. `quota` is left out when it could not be read; everything else is still answered. Limited per key: a 429 here is that limit, never a sign the key stopped working.",
        success: ok("The key's owner, the key and the quota", schemaRef("Me")),
        errors: ["Unauthorized", "RateLimited"],
      }),
    },
    "/demo-scan": {
      post: operation("demoScan.create", {
        tags: ["Scans"],
        summary: "Run a demo scan",
        description:
          "A quick anonymous scan of one page, the one the landing page runs. Nothing is stored, and the answer arrives in the response rather than by polling. The budget is small and per visitor: `remaining` and `limit` in the answer say how much of it is left.",
        requestBody: schemaRef("DemoScanRequest"),
        success: ok("The demo scan's findings", schemaRef("DemoScanResult")),
        errors: ["BadRequest", "Forbidden", "RateLimited"],
        otherErrors: {
          "422": errorAnswer("The target could not be fetched."),
        },
      }),
    },
    "/finding-types": {
      get: operation("findingTypes.list", {
        tags: ["System"],
        summary: "List finding types",
        description: `Every check the engine can report: id, type, title, category, severity and description, with per-category counts. Read the count from the answer rather than hardcoding it. The same body is served at ${PREFIX.V3}/finding-types until API v3 is retired. Limited per address; every answer says how much is left in RateLimit and RateLimit-Policy.`,
        success: {
          "200": {
            description: "The catalogue of checks",
            headers: {
              "RateLimit-Policy": ref("headers", "RateLimit-Policy"),
              RateLimit: ref("headers", "RateLimit"),
            },
            ...json(schemaRef("FindingTypes")),
          },
        },
        errors: ["RateLimited"],
      }),
    },
    "/openapi.json": {
      get: operation("openapi.get", {
        tags: ["System"],
        summary: "Get this document",
        description: `The OpenAPI 3.1 description of API v4, this document. The v3 one, at ${V3_ADDRESSES.OPENAPI}, retires with API v3.`,
        success: ok("This document", { type: "object" }),
        errors: [],
      }),
    },
    "/billing/plan-limits": {
      get: operation("planLimits.list", {
        tags: ["System"],
        summary: "List plan limits",
        description:
          "What each plan includes, by plan id: daily scans, API requests, keys, teams, schedules and the rest. `null` means unlimited and 0 means the plan does not include it. These are the plans' own numbers, so read `quota` from GET /auth/me for what one account has left. A server with billing switched off applies none of them. Limited per address; every answer says how much is left in RateLimit and RateLimit-Policy.",
        success: {
          "200": {
            description: "Every plan's limits",
            headers: {
              "RateLimit-Policy": ref("headers", "RateLimit-Policy"),
              RateLimit: ref("headers", "RateLimit"),
            },
            ...json(schemaRef("PlanLimits")),
          },
        },
        errors: ["RateLimited"],
      }),
    },
    "/history": {
      get: operation("history.list", {
        tags: ["History"],
        summary: "List scan history",
        description:
          "The caller's own past scans, most recent first, a page at a time. Compare `offset + scans.length` with `matched`, or read `truncated`, to know whether there is another page.",
        parameters: [
          {
            name: "limit",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 1 },
            description:
              "Rows to return. Clamped to the deployment's largest page, which the answer reports as `maxLimit`.",
          },
          {
            name: "offset",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 0, default: 0 },
            description: "Rows to skip.",
          },
          {
            name: "q",
            in: "query",
            required: false,
            schema: { type: "string" },
            description: "Only scans whose URL contains this text.",
          },
          {
            name: "tag",
            in: "query",
            required: false,
            schema: { type: "string" },
            description: "Only scans carrying this tag.",
          },
          {
            name: "type",
            in: "query",
            required: false,
            schema: {
              type: "string",
              enum: [...TARGET_TYPES, "unclassified"],
            },
            description:
              "Only scans of this target type. `unclassified` is the scans the scanner could not or did not classify: older scans, single-page scans behind a login, raw IP and non-HTTP targets, and ones it could not tell apart. Repository scans are never in it. Any other value is a 400 that lists these.",
          },
        ],
        success: ok("A page of past scans", schemaRef("HistoryPage")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
      delete: operation("history.clear", {
        tags: ["History"],
        summary: "Clear all scan history",
        description:
          "Delete every one of the caller's own past scans, not only the page GET returns. It cannot be undone.",
        success: ok("The history is cleared", schemaRef("Deleted")),
        errors: ["Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/history/{id}": {
      parameters: SCAN_ID_PATH,
      get: operation("history.get", {
        tags: ["History"],
        summary: "Get one scan",
        description:
          "One past scan with its full result. Owner, or a member of a team it is shared with.",
        success: ok("The scan", schemaRef("Scan")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
      patch: operation("history.update", {
        tags: ["History"],
        summary: "Update a scan's notes, visibility or teams",
        description:
          "Send only the fields to change: a field left out is kept, and a body with none of them is a 400. Only the owner may change isPublic, and turning it off revokes the share link. `teamIds` is the complete set of teams to share with, not a list to add.",
        requestBody: schemaRef("HistoryUpdateRequest"),
        success: ok(
          "The scan's notes, visibility and teams as they now are",
          schemaRef("HistoryUpdate"),
        ),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
      delete: operation("history.delete", {
        tags: ["History"],
        summary: "Delete one scan",
        description:
          "Remove one past scan. A whole-site scan goes with the page results it wrote. Owner only. It cannot be undone.",
        success: ok("The scan is deleted", schemaRef("Deleted")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
    },
    "/history/{id}/report": {
      parameters: SCAN_ID_PATH,
      get: operation("history.report", {
        tags: ["History"],
        summary: "Export a scan report",
        description:
          "One scan rendered as JSON, SARIF, PDF, Markdown, CSV or a compliance summary. The file is the answer, in the format's own media type.",
        parameters: [
          {
            name: "format",
            in: "query",
            required: false,
            schema: {
              type: "string",
              enum: [
                "json",
                "sarif",
                "pdf",
                "md",
                "markdown",
                "compliance",
                "csv",
              ],
              default: "json",
            },
            description: "`markdown` is the same as `md`.",
          },
          {
            name: "includeSuppressed",
            in: "query",
            required: false,
            schema: { type: "boolean", default: false },
            description:
              "Include findings marked a false positive. `summary` always counts the findings actually returned.",
          },
          {
            name: "applyTriage",
            in: "query",
            required: false,
            schema: { type: "boolean", default: false },
            description:
              "Mark findings closed as accepted risk or won't fix as SARIF `suppressions`, which GitHub Code Scanning reads as dismissed. Turning it on changes what a CI gate counts.",
          },
          {
            name: "minConfidence",
            in: "query",
            required: false,
            schema: { type: "integer", minimum: 0, maximum: 99, default: 0 },
            description:
              "Leave out findings the scanner is less sure of than this. It reads the confidence the grade uses, which the AI verdict and a re-check never move, so a gate built on it judges what the scan proved. The findings left out are not in `findings` or `summary`, and the JSON answer and the SARIF run's properties carry `excludedLowConfidence`, how many. 0, the default, keeps every finding. Anything that is not a whole number from 0 to 99 is a 400.",
          },
        ],
        success: ok(
          "The report in the requested format. As JSON it is the scan `GET /history/{id}` returns, with `excludedLowConfidence` when `minConfidence` is set.",
        ),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
        otherErrors: {
          "409": errorAnswer(
            "The scan has not completed (CONFLICT). Export it once it has.",
          ),
        },
      }),
    },
    "/history/{id}/compare": {
      parameters: SCAN_ID_PATH,
      get: operation("history.compare", {
        tags: ["History"],
        summary: "Compare two scans",
        description:
          "What changed between two finished scans of yours, the older one as `before` whichever way round you name them. A finding that is only in the older scan is in `removed`, one at a new severity in `changed`. Look at `incomplete` first: a scan that could not read everything may miss a finding that is still there.",
        parameters: [
          {
            name: "with",
            in: "query",
            required: false,
            schema: { type: "string" },
            description:
              "The other scan's id. Left out, it is the finished scan of the same address before this one.",
          },
        ],
        success: ok("What changed", schemaRef("ScanComparison")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
        otherErrors: {
          "409": errorAnswer("One of the scans did not finish (CONFLICT)."),
        },
      }),
    },
    "/history/{id}/screenshot": {
      parameters: SCAN_ID_PATH,
      get: operation("history.screenshot", {
        tags: ["History"],
        summary: "Get a scan's screenshot",
        description:
          "The picture of the page taken with the scan. The image is the answer, in its own media type. A scan has one only when it was asked for one.",
        success: ok("The image."),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
    },
    "/history/{id}/findings/{findingId}": {
      parameters: [
        ...SCAN_ID_PATH,
        {
          name: "findingId",
          in: "path",
          required: true,
          schema: { type: "string" },
          description: "The finding's `id`, as the scan lists it.",
        },
      ],
      patch: operation("history.updateFinding", {
        tags: ["History"],
        summary: "Set what you did about a finding",
        description:
          "Your own tracking of one finding. It holds on every scan of the same address, before and after this one, and does not change the grade. `accepted_risk` and `wont_fix` also stop its alerts for this address. `open` clears it, with its note and date. A new note is private: showing one on shared pages is done on the website.",
        requestBody: schemaRef("FindingUpdateRequest"),
        success: ok(
          "The finding's tracking as it now is",
          schemaRef("FindingTracking"),
        ),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
    },
    "/history/{id}/share": {
      parameters: SCAN_ID_PATH,
      post: operation("history.share", {
        tags: ["History"],
        summary: "Make a share link",
        description:
          "A link that shows one finished scan of yours to anyone who has it, without an account. A scan has one link: asking again returns it, with the fields you sent changed. Send `{}` for a private link that never expires.",
        requestBody: schemaRef("ShareRequest"),
        success: ok("The link", schemaRef("ShareLink")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
        otherErrors: {
          "409": errorAnswer("The scan has not completed (CONFLICT)."),
        },
      }),
      delete: operation("history.unshare", {
        tags: ["History"],
        summary: "Remove a share link",
        description:
          "The link stops working. Sharing the scan again makes a new one.",
        success: ok("The link is gone", schemaRef("Deleted")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
    },
    "/history/{id}/tags": {
      parameters: SCAN_ID_PATH,
      post: operation("history.addTag", {
        tags: ["History"],
        summary: "Add a tag to a scan",
        description:
          "Stored trimmed and in lower case. A tag the scan already has changes nothing. `GET /history/{id}` lists a scan's tags.",
        requestBody: schemaRef("TagRequest"),
        success: ok("The scan's tags", schemaRef("ScanTags")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
    },
    "/history/{id}/tags/{tag}": {
      parameters: [
        ...SCAN_ID_PATH,
        {
          name: "tag",
          in: "path",
          required: true,
          schema: { type: "string" },
          description: "The tag, URL encoded. Upper and lower case are equal.",
        },
      ],
      delete: operation("history.removeTag", {
        tags: ["History"],
        summary: "Remove a tag from a scan",
        description:
          "Yours or one VulnRadar added. A tag the scan does not have changes nothing.",
        success: ok("The scan's tags", schemaRef("ScanTags")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
    },
    "/history/{id}/summary": {
      parameters: SCAN_ID_PATH,
      post: operation("history.summarize", {
        tags: ["History"],
        summary: "Summarise a scan in plain English",
        description:
          "An AI summary of a completed scan you own, saved onto the scan. Once one exists a plain call returns it without a new AI call; pass regenerate=true to replace it.",
        parameters: [
          {
            name: "regenerate",
            in: "query",
            required: false,
            schema: { type: "boolean", default: false },
            description: "Write a fresh summary over the saved one.",
          },
        ],
        success: ok("The summary", schemaRef("ScanSummary")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
        otherErrors: {
          "409": errorAnswer(
            "The account's saved AI provider key can no longer be read. Save it again, or switch back to the deployment's AI.",
          ),
          "502": errorAnswer("The AI provider returned nothing usable."),
        },
      }),
    },
    "/scan": {
      post: operation("scan.create", {
        tags: ["Scans"],
        summary: "Start a scan",
        description: `Start a scan of one page in the background. ${SCAN_DESCRIPTION_TAIL}`,
        requestBody: schemaRef("ScanCreateRequest"),
        success: created("The scan is queued", "ScanCreated"),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/scan/authenticated": {
      post: operation("scan.createAuthenticated", {
        tags: ["Scans"],
        summary: "Scan a page behind a login",
        description:
          "Log in, then scan one page. Unlike POST /scan this waits for the result, so there is nothing to poll. The login details stay in memory for the length of the call and are never written to a table, a log line or an audit record. The scan is private unless isPublic is true.",
        requestBody: schemaRef("AuthenticatedScanRequest"),
        success: ok(
          "The finished scan, with an authReport",
          schemaRef("AuthenticatedScan"),
        ),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "422": errorAnswer(
            "The login failed or could not be confirmed (AUTH_FAILED).",
          ),
          "502": errorAnswer(
            "The login worked but the page could not be reached afterwards.",
          ),
        },
      }),
    },
    "/scan/bulk": {
      post: operation("scan.createBulk", {
        tags: ["Scans"],
        summary: "Start a scan of several URLs",
        description:
          "Queue a one-page scan for each URL, up to the plan's per-request cap. Each URL is one daily scan. Every URL gets a row in `results`, queued with its scan id or refused with an error code, and `submitted` counts every entry sent.",
        requestBody: schemaRef("BulkCreateRequest"),
        success: created("The batch is admitted", "BulkResult"),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/scan/crawl": {
      post: operation("scan.createCrawl", {
        tags: ["Scans"],
        summary: "Start a crawl",
        description: `Scan several pages of one site, up to the plan's crawl page limit: the pages in \`urls\`, or the ones the crawler finds. ${SCAN_DESCRIPTION_TAIL}`,
        requestBody: schemaRef("CrawlCreateRequest"),
        success: created("The crawl is queued", "ScanCreated"),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "422": errorAnswer(
            "`auth` was sent and the login failed or could not be confirmed (AUTH_FAILED).",
          ),
        },
      }),
    },
    "/scan/crawl/discover": {
      post: operation("scan.discoverCrawl", {
        tags: ["Scans"],
        summary: "List the pages a crawl would scan",
        description:
          "The same-host links a crawl would cover, without scanning any of them, so it costs no daily scan. Pass the ones you want to POST /scan/crawl as `urls`.",
        requestBody: schemaRef("CrawlDiscoverRequest"),
        success: ok("The pages found", schemaRef("CrawlDiscoverResult")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "422": errorAnswer(
            "`auth` was sent and the login failed or could not be confirmed (AUTH_FAILED).",
          ),
        },
      }),
    },
    "/scan/discover": {
      post: operation("scan.discover", {
        tags: ["Scans"],
        summary: "Find subdomains",
        description: `Subdomains of a domain from passive sources and a DNS sweep of common names. Answers are cached per domain for ${CONFIG_SUBDOMAIN_CACHE_TTL_HOURS} hours. The call waits until discovery finishes; send a progressToken to follow it meanwhile.`,
        requestBody: schemaRef("DiscoverRequest"),
        success: ok("The subdomains found", schemaRef("DiscoverResult")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/scan/discover/progress/{progressToken}": {
      parameters: [
        {
          name: "progressToken",
          in: "path",
          required: true,
          schema: { type: "string" },
          description:
            "The progressToken sent with POST /scan/discover. Not a scan id.",
        },
      ],
      get: operation("scan.discoverProgress", {
        tags: ["Scans"],
        summary: "Follow a subdomain discovery",
        description:
          "The stage a POST /scan/discover with this progressToken has reached. Read-only: the POST's own answer is the result. An unknown token reports `queued`, so a poll that starts early looks the same as a typo. Progress is kept in memory on the instance that runs the discovery and is dropped soon after it ends.",
        success: ok("The current stage", schemaRef("DiscoveryProgress")),
        errors: ["Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/scan/reputation": {
      get: operation("scan.reputation", {
        tags: ["Scans"],
        summary: "Look up a host's reputation",
        description:
          "Whether the host has been scanned by anyone, and what the latest scan found. Pass `url` too for an exact-page answer where one exists. A host-level answer never echoes the URL someone else scanned.",
        parameters: [
          {
            name: "host",
            in: "query",
            required: true,
            schema: { type: "string" },
            description: "The hostname to look up.",
          },
          {
            name: "url",
            in: "query",
            required: false,
            schema: { type: "string" },
            description:
              "A full URL on that host. A scan of this exact page wins over the host-level answer, and matchType is then `exact`.",
          },
        ],
        success: ok(
          "The host's record, or known: false for a host never scanned",
          schemaRef("Reputation"),
        ),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/scan/status/{id}": {
      parameters: SCAN_ID_PATH,
      get: operation("scan.status", {
        tags: ["Scans"],
        summary: "Get a scan's progress and result",
        description:
          "Progress while the scan runs and the full result under `result` once it has completed. A scan that failed is still a 200, with status `failed`, `errorMessage` and `failureKind`.",
        success: ok("The scan's state", schemaRef("ScanStatus")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
      delete: operation("scan.cancel", {
        tags: ["Scans"],
        summary: "Cancel a scan",
        description:
          "Stop a scan that is still pending or running. It stays in history as failed, with failureKind `cancelled`. Cancelling does not count against the daily scans.",
        success: ok("The scan is cancelled", schemaRef("ScanCancelled")),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
        otherErrors: {
          "409": errorAnswer(
            "The scan has already finished (SCAN_NOT_CANCELLABLE).",
          ),
        },
      }),
    },
    "/scan/verify": {
      post: operation("scan.verify", {
        tags: ["Scans"],
        summary: "AI-check a scan's findings",
        description:
          "Run every finding of a scan you own past the AI check and save its verdict, confidence and reason onto the scan, or pass `findingId` to check one finding and leave the rest as they are (an id that is not in the scan answers 404). Uses the account's AI allowance unless it has its own AI provider key. Shares its rate limit with POST /scan/verify-batch. Long-running, so allow a generous client timeout.",
        requestBody: schemaRef("VerifyRequest"),
        success: ok(
          "The findings with their verdicts",
          schemaRef("VerifyResult"),
        ),
        errors: [
          "BadRequest",
          "Unauthorized",
          "Forbidden",
          "NotFound",
          "RateLimited",
        ],
      }),
    },
    "/scan/verify-batch": {
      post: operation("scan.verifyBatch", {
        tags: ["Scans"],
        summary: "AI-check findings you send",
        description:
          "The same check as POST /scan/verify over findings that need not belong to a stored scan. Nothing is saved: the answer is your findings with the verdicts added. A pass the AI allowance stopped partway is a 200 with `ai.budgetExhausted`; one it stopped before any verdict is a 429. Long-running, so allow a generous client timeout.",
        requestBody: schemaRef("VerifyBatchRequest"),
        success: ok(
          "Your findings with their verdicts",
          schemaRef("VerifyBatchResult"),
        ),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/badges": {
      get: operation("badges.list", {
        tags: ["Badges"],
        summary: "List your badges",
        description:
          "The site badges that are switched on, newest first, with what each one shows and the address of its image.",
        success: ok("Your badges", schemaRef("BadgePage")),
        errors: ["Unauthorized", "Forbidden", "RateLimited"],
      }),
      post: operation("badges.create", {
        tags: ["Badges"],
        summary: "Make a badge for a site",
        description:
          "A badge for a site you have a finished scan of. It follows that site's newest public scan, so the image never has to be replaced. Asking again for the same site answers 200 with the badge you already have, and making one that was turned off gives it a new token.",
        requestBody: schemaRef("BadgeCreateRequest"),
        success: {
          ...ok("The site already had a badge", schemaRef("Badge")),
          "201": {
            description: "The badge is made",
            ...json(schemaRef("Badge")),
          },
        },
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("You have no finished scan of this address."),
        },
      }),
    },
    "/badges/{token}": {
      parameters: [
        {
          name: "token",
          in: "path",
          required: true,
          schema: { type: "string" },
          description: "The badge's token, the last part of its image address.",
        },
      ],
      patch: operation("badges.update", {
        tags: ["Badges"],
        summary: "Change a badge",
        description:
          "Send `scope` or `options`, one at a time. The embed does not change: the image shows the new look within five minutes. A look of your own needs a plan with the badge builder and is a 403 without it; `scope` and `options: null` work on every plan.",
        requestBody: schemaRef("BadgeUpdateRequest"),
        success: ok("The badge as it now is", schemaRef("Badge")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such badge, or it is not yours."),
        },
      }),
      delete: operation("badges.revoke", {
        tags: ["Badges"],
        summary: "Turn a badge off",
        description:
          "The image stops showing a result everywhere it is embedded. No scan is deleted.",
        success: ok("The badge is off", schemaRef("Deleted")),
        errors: ["Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such badge, or it is not yours."),
        },
      }),
    },
    "/schedules": {
      get: operation("schedules.list", {
        tags: ["Schedules"],
        summary: "List your scheduled scans",
        description:
          "Your own schedules and the ones your teams share with you, newest first. `owned` tells them apart.",
        success: ok("Your schedules", schemaRef("SchedulePage")),
        errors: ["Unauthorized", "Forbidden", "RateLimited"],
      }),
      post: operation("schedules.create", {
        tags: ["Schedules"],
        summary: "Make a scheduled scan",
        description:
          "A scan that runs by itself, weekly and private unless you say otherwise. A site has one running schedule: asking again answers 200 with the one it has, unchanged. Each run spends a daily scan, or one per page when `mode` is `deep`. The plan caps how many schedules you hold and how often they run, and a cap is a 400. `keepLatestOnly` deletes scans, so it also needs scan:delete. `aiReview` spends your AI allowance, so it also needs scan:write.",
        requestBody: schemaRef("ScheduleCreateRequest"),
        success: {
          ...ok("The site already had a schedule", schemaRef("Schedule")),
          "201": {
            description: "The schedule is made",
            ...json(schemaRef("Schedule")),
          },
        },
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/schedules/{scheduleId}": {
      parameters: [
        {
          name: "scheduleId",
          in: "path",
          required: true,
          schema: { type: "integer" },
          description: "The schedule's id.",
        },
      ],
      patch: operation("schedules.update", {
        tags: ["Schedules"],
        summary: "Change, pause or resume a schedule",
        description:
          "Send only the fields to change. `active: false` pauses it and `true` resumes it, at the next time it was due to run. A teammate who may run scans can change when it runs; what it scans is the owner's.",
        requestBody: schemaRef("ScheduleUpdateRequest"),
        success: ok("The schedule as it now is", schemaRef("Schedule")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such schedule, or not one you may see."),
        },
      }),
      delete: operation("schedules.delete", {
        tags: ["Schedules"],
        summary: "Delete a schedule",
        description: "It stops running. The scans it made stay.",
        success: ok("The schedule is deleted", schemaRef("Deleted")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such schedule, or not one you may see."),
        },
      }),
    },
    "/webhooks": {
      get: operation("webhooks.list", {
        tags: ["Webhooks"],
        summary: "List your webhooks",
        description:
          "Your own webhooks and the ones your teams share with you, newest first. The address is never in an answer, only its host: on Discord and Slack the address is what lets anyone post there.",
        success: ok("Your webhooks", schemaRef("WebhookPage")),
        errors: ["Unauthorized", "Forbidden", "RateLimited"],
      }),
      post: operation("webhooks.create", {
        tags: ["Webhooks"],
        summary: "Make a webhook",
        description:
          "An address told about every finished scan. It has to be a public https one. The type is read from the address unless you name it, and Discord, Slack and Teams need a plan with chat alerts. `secret` signs every delivery and is in this answer only: a new one is made on the website. The plan caps how many you can have, and the account gets a mail. Its deliveries say what your scans found, so it also needs scan:read.",
        requestBody: schemaRef("WebhookCreateRequest"),
        success: {
          "201": {
            description: "The webhook is made",
            ...json(schemaRef("WebhookCreated")),
          },
        },
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/webhooks/{webhookId}": {
      parameters: [WEBHOOK_ID],
      patch: operation("webhooks.update", {
        tags: ["Webhooks"],
        summary: "Change, pause or resume a webhook",
        description:
          "Send only the fields to change. `active: false` pauses it, and `true` resumes it with a clean failure count. A teammate who may edit it can pause, rename and filter it; where it sends is the owner's. A new address, a new type or a pause mails the owner, and a new address also needs scan:read.",
        requestBody: schemaRef("WebhookUpdateRequest"),
        success: ok("The webhook as it now is", schemaRef("Webhook")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such webhook, or not one you may see."),
        },
      }),
      delete: operation("webhooks.delete", {
        tags: ["Webhooks"],
        summary: "Delete a webhook",
        description:
          "Nothing more is sent to it, and its delivery log goes with it.",
        success: ok("The webhook is deleted", schemaRef("Deleted")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such webhook, or not one you may see."),
        },
      }),
    },
    "/webhooks/{webhookId}/deliveries": {
      parameters: [WEBHOOK_ID],
      get: operation("webhooks.deliveries", {
        tags: ["Webhooks"],
        summary: "See what a webhook sent",
        description:
          "Its last 50 attempts, newest first, with the status the address answered. What was sent, and the text of the answer, are not in it.",
        success: ok("The attempts", schemaRef("WebhookDeliveryPage")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such webhook, or not one you may see."),
        },
      }),
    },
    "/domains": {
      get: operation("domains.list", {
        tags: ["Domains"],
        summary: "List your domains",
        description:
          "Your own domains and the ones your teams share with you, newest first. `usableForScanning` says whether you may run active probes and port scans on it.",
        success: ok("Your domains", schemaRef("DomainPage")),
        errors: ["Unauthorized", "Forbidden", "RateLimited"],
      }),
      post: operation("domains.create", {
        tags: ["Domains"],
        summary: "Add a domain",
        description:
          "It starts pending. Publish the TXT record in the answer, then check it. Asking again for a domain you have answers 200 with the one it has. Your plan caps how many domains you hold, and that cap is a 400. Removing a domain, sharing it with a team and blocking scans of it stay on the website.",
        requestBody: schemaRef("DomainCreateRequest"),
        success: {
          ...ok("You already had this domain", schemaRef("Domain")),
          "201": {
            description: "The domain is added",
            ...json(schemaRef("Domain")),
          },
        },
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
      }),
    },
    "/domains/{domainId}/verify": {
      parameters: [
        {
          name: "domainId",
          in: "path",
          required: true,
          schema: { type: "integer" },
          description: "The domain's id.",
        },
      ],
      post: operation("domains.verify", {
        tags: ["Domains"],
        summary: "Check a domain's DNS record",
        description:
          "Looks the TXT record up now and answers what it found. A record that is missing or wrong is a 200 with `verified: false` and the reason in `error`, and a domain that was verified stops being so. When DNS does not answer it is a 503 and nothing changes.",
        success: ok("What the lookup found", schemaRef("DomainCheck")),
        errors: ["BadRequest", "Unauthorized", "Forbidden", "RateLimited"],
        otherErrors: {
          "404": errorAnswer("No such domain, or not one you may see."),
        },
      }),
    },
    [FROZEN.HEALTH]: {
      servers: [
        {
          url: "/",
          description: "The origin: this URL is not under any API version",
        },
      ],
      get: {
        operationId: "health.ready",
        tags: ["Permanent URLs"],
        summary: "Readiness check",
        description:
          "Whether this deployment can serve traffic: the database answers and its schema is ready. 200 when it can and 503 when it cannot, so an orchestrator can act on the status alone. This URL keeps working whatever API version is current.",
        security: [],
        responses: {
          "200": { description: "Ready (status: ok)" },
          "503": {
            description: "Not ready (status: degraded or unhealthy)",
          },
        },
      },
    },
    [FROZEN.API_HEALTH]: {
      servers: [
        {
          url: "/",
          description: "The origin: this URL is not under any API version",
        },
      ],
      get: {
        operationId: "apiHealth.get",
        tags: ["Permanent URLs"],
        summary: "API versions and client releases",
        description:
          "Which API versions this server speaks, the retirement date of any that is deprecated, and the current and minimum release of each first-party client, for a client deciding whether to warn its user. It never tells a client to switch API version. This URL keeps working whatever API version is current.",
        security: [],
        responses: {
          "200": {
            description:
              "The answer. `status` is degraded when the database did not respond.",
            ...json(schemaRef("ApiHealth")),
          },
          "429": ref("responses", "RateLimited"),
        },
      },
    },
  };
}

const SCAN_REQUEST_NOTES = {
  url: {
    description:
      "A hostname, full URL or public IPv4. https:// is added when the scheme is left out.",
    example: "example.com",
  },
  scanners: {
    description:
      "Categories of checks to run. Leave it out for all of the defaults. active-probes is opt-in and needs a verified domain.",
    example: ["headers", "ssl"],
  },
  portScan: {
    description:
      "Also sweep common ports and services. Needs the target's domain to be verified on the account, like active-probes.",
    example: false,
  },
  isPublic: {
    description:
      "Whether the result is listed publicly. Leave it out for the account default.",
  },
  captureScreenshot: {
    description: "Capture a screenshot of the page with the findings.",
  },
  teamIds: {
    description:
      "Teams to share the scan with when it is created. You must be a member of each.",
  },
  targetType: {
    default: "auto",
    description:
      "What the target is, when you know better than the scanner. `auto` lets the scanner tell from the first response. A type you give decides which checks run and which are marked not applicable, and the scanner's own answer is still kept beside it. Any other value is a 400 that lists these.",
    example: "rest-api",
  },
};

const SCAN_AUTH = {
  type: "object",
  required: ["method"],
  properties: {
    method: { type: "string", enum: ["form", "header", "cookie"] },
  },
  description:
    "How to log in. Nothing under this key is ever written to a table, a log line or an audit record.",
  discriminator: { propertyName: "method" },
  oneOf: [
    {
      type: "object",
      title: "form",
      required: ["method", "username", "password"],
      properties: {
        method: { type: "string", enum: ["form"], example: "form" },
        username: { type: "string" },
        password: { type: "string" },
        loginUrl: {
          type: "string",
          description:
            "Where the login form is. Defaults to the target's own origin.",
        },
        usernameField: {
          type: "string",
          description:
            "The username input's name, when detection gets it wrong.",
        },
        passwordField: {
          type: "string",
          description:
            "The password input's name, when detection gets it wrong.",
        },
      },
    },
    {
      type: "object",
      title: "header",
      required: ["method", "headerValue"],
      properties: {
        method: { type: "string", enum: ["header"], example: "header" },
        headerName: {
          type: "string",
          default: "Authorization",
          description: "The header sent with every same-origin request.",
        },
        headerValue: { type: "string" },
      },
    },
    {
      type: "object",
      title: "cookie",
      required: ["method", "cookies"],
      properties: {
        method: { type: "string", enum: ["cookie"], example: "cookie" },
        cookies: {
          type: "array",
          minItems: 1,
          description:
            "Cookies sent with every same-origin request, and dropped on any redirect to another origin.",
          items: {
            type: "object",
            required: ["name", "value"],
            properties: {
              name: { type: "string" },
              value: { type: "string" },
            },
          },
        },
      },
    },
  ],
};

const AI_OUTCOME = {
  type: "object",
  required: ["configured", "verdicts", "attempted"],
  description:
    "Whether the AI pass really ran, so one that judged nothing does not read like one that cleared everything.",
  properties: {
    configured: {
      type: "boolean",
      description:
        "An AI endpoint was available: the deployment's own, or the account's provider key.",
    },
    verdicts: {
      type: "integer",
      minimum: 0,
      description:
        "Findings that came back with a verdict. 0: none was judged.",
    },
    attempted: {
      type: "integer",
      minimum: 0,
      description: "Findings there were to judge.",
    },
    rateLimited: {
      type: "boolean",
      description:
        "The AI provider rate-limited the pass, which stopped there.",
    },
    budgetExhausted: {
      type: "boolean",
      description:
        "The AI allowance covered only part of the pass. The findings after the point it stopped carry no verdict.",
    },
  },
};

/** The lowest score confidenceLabel gives a label, so the prose cannot drift from the grade. */
function lowestScoreLabelled(label: ReturnType<typeof confidenceLabel>) {
  for (let score = 1; score <= 99; score++) {
    if (confidenceLabel(score) === label) return score;
  }
  return 1;
}

const HIGH_CONFIDENCE = lowestScoreLabelled("high");
const MEDIUM_CONFIDENCE = lowestScoreLabelled("medium");

/**
 * The confidence keys of a finding, shared with the v3 builder in
 * openapi-spec.ts so the two documents describe one model.
 */
export const FINDING_CONFIDENCE_PROPERTIES: Record<string, Json> = {
  confidence: {
    type: "integer",
    description: `1 to 99: how sure the scanner is that this is a real problem, from its evidence, the check's track record, a re-check and the AI verdict. ${HIGH_CONFIDENCE} and up counts fully toward the grade, ${MEDIUM_CONFIDENCE} to ${HIGH_CONFIDENCE - 1} counts half, under ${MEDIUM_CONFIDENCE} a quarter. The grade itself reads only the evidence and the track record, never the AI verdict or a re-check. A scan stored before 4.0.0 can carry any value from 0 to 100.`,
    example: 92,
  },
  confidenceFactors: {
    type: "array",
    description:
      "Why the score is what it is, one entry per reason. Absent on a scan stored before 4.0.0.",
    items: {
      type: "object",
      required: ["source", "reason"],
      properties: {
        source: {
          type: "string",
          enum: ["evidence", "history", "recheck", "ai", "you"],
          description:
            "evidence: what the check saw. history: how often people marked this check a false positive. recheck: a later re-check saw it again. ai: the AI verdict. you: your own false-positive mark, which takes the finding out of the score and has no effect number.",
        },
        effect: {
          type: "number",
          description:
            "Points this reason added to or took from the score. Absent for `you`.",
        },
        reason: { type: "string", maxLength: 160 },
      },
    },
  },
  aiModel: {
    type: "string",
    description:
      "The model that gave the AI verdict. Present only after AI verification has run over this finding.",
  },
  aiCheckedAt: {
    type: "string",
    format: "date-time",
    description:
      "When the AI gave its verdict. Present only after AI verification has run over this finding.",
  },
  aiChecks: {
    type: "array",
    maxItems: 4,
    description:
      "What the AI checked before giving its verdict, written by the model. Present only after AI verification has run over this scan.",
    items: {
      type: "object",
      required: ["text"],
      properties: {
        text: { type: "string", maxLength: 160 },
        evidence: {
          type: "object",
          required: ["kind", "ref"],
          properties: {
            kind: {
              type: "string",
              enum: ["probe", "body", "header", "scanner_saw"],
            },
            ref: { type: "string", maxLength: 80 },
          },
        },
      },
    },
  },
};

/** The bodies v4 passes through unchanged, which lib/api/v4/schemas leaves out. */
const SCHEDULE_TIMING = {
  frequency: {
    type: "string",
    enum: Object.keys(FREQUENCIES),
    description: "How often it runs.",
  },
  preferredHourUtc: {
    type: "integer",
    minimum: 0,
    maximum: 23,
    description: "The hour it runs, in UTC. An hourly schedule ignores it.",
  },
  preferredDayOfWeek: {
    type: "integer",
    minimum: 0,
    maximum: 6,
    description: "For a weekly schedule: 0 is Sunday.",
  },
  preferredDayOfMonth: {
    type: "integer",
    minimum: 1,
    maximum: 28,
    description: "For a monthly schedule.",
  },
};

const SCHEDULE_SCAN = {
  isPublic: {
    type: "boolean",
    description:
      "Whether its results are public. A badge only follows public ones.",
  },
  mode: {
    type: "string",
    enum: ["quick", "deep"],
    description: "`quick` is the start page, `deep` crawls the site.",
  },
  scanners: {
    type: ["array", "null"],
    items: { type: "string" },
    description: "The scanner categories to run. Null is all of them.",
  },
  portScan: {
    type: "boolean",
    description: "Only for a domain you have verified.",
  },
  captureScreenshot: { type: "boolean" },
  keepLatestOnly: {
    type: "boolean",
    description:
      "After each run that works, delete this site's older scheduled results. Scans you started and scans with a share link stay.",
  },
  aiReview: {
    type: "boolean",
    description:
      "After each run that works, check the findings with AI and write a summary. It uses your AI allowance and then your AI credits, or your own AI key.",
  },
};

const DOMAIN_STATUS = {
  type: "string",
  enum: ["pending", "verified", "reverify_failed"],
  description:
    "`pending` until the first check, `reverify_failed` when the last check did not find the record.",
};

const SCHEDULE_URL = {
  type: "string",
  description: "An http or https URL.",
  example: "https://example.com",
};

const WEBHOOK_ID = {
  name: "webhookId",
  in: "path",
  required: true,
  schema: { type: "integer" },
  description: "The webhook's id.",
};

const WEBHOOK_FIELDS = {
  name: {
    type: "string",
    maxLength: WEBHOOK_NAME_MAX,
    description: "What it is called in your list.",
  },
  events: {
    type: "array",
    minItems: 1,
    items: { type: "string", enum: WEBHOOK_EVENTS },
    description: "What it is told about.",
  },
  minSeverity: {
    type: ["string", "null"],
    enum: [...SEVERITY_ORDER, null],
    description:
      "Only scans with a finding this severe or worse. Null is every scan.",
  },
};

const WEBHOOK_REQUEST = {
  url: {
    type: "string",
    description: "A public https address.",
    example: "https://example.com/hooks/vulnradar",
  },
  type: {
    type: "string",
    enum: ["auto", ...WEBHOOK_TYPES],
    description: "`auto`, or left out, reads it from the `url` sent with it.",
  },
  ...WEBHOOK_FIELDS,
};

const WEBHOOK_ANSWER = {
  id: { type: "integer" },
  type: { type: "string", enum: WEBHOOK_TYPES },
  urlHost: {
    type: ["string", "null"],
    description: "The host of the address, never the whole address.",
  },
  active: { type: "boolean", description: "False while it is paused." },
  ...WEBHOOK_FIELDS,
  owned: {
    type: "boolean",
    description: "False for one a teammate shares with you.",
  },
  consecutiveFailures: {
    type: "integer",
    description: "Failed events in a row. It pauses by itself after too many.",
  },
  lastFailureAt: { type: ["string", "null"], format: "date-time" },
  pausedBySystem: {
    type: "boolean",
    description: "True when it was paused for failing, not by a person.",
  },
  createdAt: { type: "string", format: "date-time" },
};

const BADGE_SCOPE = {
  type: "string",
  enum: ["user", "global"],
  description:
    "Whose scans it follows: `user` is only yours, `global` is anyone's newest public scan of the site.",
};

const choice = (values: readonly string[]) => ({
  type: "string",
  enum: [...values],
});

const BADGE_OPTIONS = {
  type: "object",
  additionalProperties: false,
  required: ["v", "label", "parts", "date", "style", "size", "theme"],
  properties: {
    v: { type: "integer", const: 1 },
    label: choice(BADGE_LABELS),
    parts: { type: "array", items: choice(BADGE_PARTS) },
    date: choice(BADGE_DATE_FORMATS),
    style: choice(BADGE_STYLES),
    size: choice(BADGE_SIZES),
    theme: choice(BADGE_THEMES),
  },
};

const PASS_THROUGH_SCHEMAS: Record<string, Json> = {
  ScanAuth: SCAN_AUTH,
  Finding: {
    type: "object",
    description:
      "One finding. Only the confidence keys are described here; the rest of a finding is as the scan stored it.",
    properties: FINDING_CONFIDENCE_PROPERTIES,
  },
  HistoryUpdateRequest: {
    type: "object",
    description: "At least one field. A field left out is kept.",
    properties: {
      notes: {
        type: "string",
        maxLength: 2000,
        description: "Your notes on the scan. Cut at 2000 characters.",
      },
      isPublic: {
        type: "boolean",
        description:
          "Whether the scan has a public share link. false revokes the link. Owner only.",
      },
      teamIds: {
        type: "array",
        items: { type: "integer" },
        description:
          "Every team the scan is shared with. [] unshares it. A team you cannot share into fails the whole request.",
      },
    },
  },
  AuthenticatedScanRequest: {
    type: "object",
    required: ["url", "auth"],
    properties: {
      url: { type: "string", example: "https://example.com/dashboard" },
      scanners: {
        type: "array",
        items: { type: "string" },
        ...SCAN_REQUEST_NOTES.scanners,
      },
      isPublic: {
        type: "boolean",
        default: false,
        description:
          "false unless sent as true, whatever the account default: a page behind a login can show anything.",
      },
      auth: schemaRef("ScanAuth"),
    },
  },
  CrawlDiscoverRequest: {
    type: "object",
    required: ["url"],
    properties: {
      url: {
        type: "string",
        description:
          "Where to start. http and https only. Discovery stays on this hostname.",
        example: "https://example.com",
      },
      auth: {
        ...schemaRef("ScanAuth"),
        description:
          "Log in first, to find the pages behind the login. A form login needs the domain to be verified on the account.",
      },
    },
  },
  CrawlDiscoverResult: {
    type: "object",
    required: ["urls"],
    properties: { urls: { type: "array", items: { type: "string" } } },
  },
  DiscoverRequest: {
    type: "object",
    required: ["url"],
    properties: {
      url: {
        type: "string",
        description: "A hostname or URL. Its registrable domain is searched.",
        example: "https://example.com",
      },
      forceRefresh: {
        type: "boolean",
        description: "Search again instead of answering from the cache.",
      },
      progressToken: {
        type: "string",
        description:
          "A token you choose for this call. Poll GET /scan/discover/progress/{progressToken} with it while the call runs; without one there is nothing to poll.",
      },
    },
  },
  DiscoverResult: {
    type: "object",
    properties: {
      domain: { type: "string" },
      subdomains: {
        type: "array",
        items: {
          type: "object",
          properties: {
            host: { type: "string" },
            source: { type: "string" },
            reachable: { type: "boolean" },
          },
        },
      },
      total: { type: "integer", minimum: 0 },
      reachable: { type: "integer", minimum: 0 },
      cached: { type: "boolean" },
    },
  },
  DiscoveryProgress: {
    type: "object",
    required: ["stage", "stageIndex", "stagesTotal"],
    properties: {
      stage: {
        type: "string",
        enum: [
          "queued",
          "querying_sources",
          "brute_force",
          "dns_resolution",
          "reachability",
          "done",
        ],
      },
      stageIndex: {
        type: "integer",
        minimum: 0,
        description:
          "The stage's position from 0, and stagesTotal once it is done, so stageIndex / stagesTotal is the fraction finished.",
      },
      stagesTotal: { type: "integer", minimum: 0 },
    },
  },
  VerifyBatchRequest: {
    type: "object",
    required: ["url", "findings"],
    properties: {
      url: { type: "string", example: "https://example.com" },
      findings: {
        type: "array",
        items: { type: "object" },
        description:
          "The findings to check, up to the deployment's batch cap. Over it is a 400 that names the cap.",
      },
    },
  },
  VerifyBatchResult: {
    type: "object",
    required: ["findings", "ai"],
    properties: {
      findings: {
        type: "array",
        items: { type: "object" },
        description: "Your findings in the order sent, with verdicts added.",
      },
      ai: schemaRef("AiVerificationOutcome"),
    },
  },
  AiVerificationOutcome: AI_OUTCOME,
  ScanSummary: {
    type: "object",
    required: ["success", "summary"],
    properties: {
      success: { type: "boolean", const: true },
      summary: { type: "string" },
      cached: {
        type: "boolean",
        description: "Present and true when the saved summary was returned.",
      },
    },
  },
  Deleted: {
    type: "object",
    required: ["message"],
    properties: {
      success: { type: "boolean", const: true },
      message: { type: "string" },
    },
  },
  ShareRequest: {
    type: "object",
    properties: {
      expiresInDays: {
        type: ["integer", "null"],
        enum: [7, 30, 90, null],
        description:
          "Null never expires. Left out, an existing link keeps its date.",
      },
      publiclyListed: {
        type: "boolean",
        description: "List it on the Public Scans page. Off unless you say so.",
      },
    },
  },
  ShareLink: {
    type: "object",
    additionalProperties: false,
    required: ["url", "token", "expiresAt", "publiclyListed"],
    properties: {
      url: { type: "string" },
      token: { type: "string" },
      expiresAt: { type: ["string", "null"], format: "date-time" },
      publiclyListed: { type: "boolean" },
    },
  },
  TagRequest: {
    type: "object",
    required: ["tag"],
    properties: { tag: { type: "string", example: "production" } },
  },
  ScanTags: {
    type: "object",
    additionalProperties: false,
    required: ["tags"],
    properties: {
      tags: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["tag", "source"],
          properties: {
            tag: { type: "string" },
            source: {
              type: "string",
              enum: ["user", "auto", "ai"],
              description: "`user` is one you added.",
            },
          },
        },
      },
    },
  },
  Schedule: {
    type: "object",
    additionalProperties: false,
    required: [
      "id",
      "url",
      "active",
      ...Object.keys(SCHEDULE_TIMING),
      ...Object.keys(SCHEDULE_SCAN),
      "owned",
      "lastRunAt",
      "nextRunAt",
      "lastOutcome",
      "lastOutcomeReason",
      "createdAt",
    ],
    properties: {
      id: { type: "integer" },
      url: { type: "string" },
      active: { type: "boolean", description: "False while it is paused." },
      ...SCHEDULE_TIMING,
      ...SCHEDULE_SCAN,
      owned: {
        type: "boolean",
        description: "False for one a teammate shares with you.",
      },
      lastRunAt: { type: ["string", "null"], format: "date-time" },
      nextRunAt: { type: ["string", "null"], format: "date-time" },
      lastOutcome: {
        type: ["string", "null"],
        description: "`scanned` when the last run worked, else why it did not.",
      },
      lastOutcomeReason: {
        type: ["string", "null"],
        description:
          "Why it did not run, or what a run that worked had to leave out.",
      },
      createdAt: { type: "string", format: "date-time" },
    },
  },
  SchedulePage: {
    type: "object",
    additionalProperties: false,
    required: ["schedules"],
    properties: {
      schedules: { type: "array", items: schemaRef("Schedule") },
    },
  },
  ScheduleCreateRequest: {
    type: "object",
    required: ["url"],
    properties: { url: SCHEDULE_URL, ...SCHEDULE_TIMING, ...SCHEDULE_SCAN },
  },
  ScheduleUpdateRequest: {
    type: "object",
    properties: {
      active: { type: "boolean", description: "False pauses, true resumes." },
      url: SCHEDULE_URL,
      ...SCHEDULE_TIMING,
      ...SCHEDULE_SCAN,
    },
  },
  Domain: {
    type: "object",
    additionalProperties: false,
    required: [
      "id",
      "domain",
      "status",
      "owned",
      "usableForScanning",
      "verificationRecordName",
      "verificationRecordValue",
      "verifiedAt",
      "lastCheckedAt",
      "lastCheckError",
      "createdAt",
    ],
    properties: {
      id: { type: "integer" },
      domain: { type: "string" },
      status: DOMAIN_STATUS,
      owned: {
        type: "boolean",
        description: "False for one a teammate shares with you.",
      },
      usableForScanning: {
        type: "boolean",
        description: "Whether you may run active probes and port scans on it.",
      },
      verificationRecordName: {
        type: "string",
        description: "The name of the TXT record to publish.",
      },
      verificationRecordValue: {
        type: ["string", "null"],
        description:
          "The value of that record, which the token file holds too. Null for a teammate's domain.",
      },
      verifiedAt: { type: ["string", "null"], format: "date-time" },
      lastCheckedAt: { type: ["string", "null"], format: "date-time" },
      lastCheckError: { type: ["string", "null"] },
      createdAt: { type: "string", format: "date-time" },
    },
  },
  DomainPage: {
    type: "object",
    additionalProperties: false,
    required: ["domains"],
    properties: { domains: { type: "array", items: schemaRef("Domain") } },
  },
  DomainCreateRequest: {
    type: "object",
    required: ["domain"],
    properties: {
      domain: {
        type: "string",
        description:
          "A domain or a subdomain. A URL is read as its host. A domain covers its subdomains.",
        example: "example.com",
      },
    },
  },
  DomainCheck: {
    type: "object",
    additionalProperties: false,
    required: ["verified", "status", "error"],
    properties: {
      verified: { type: "boolean" },
      status: DOMAIN_STATUS,
      error: {
        type: ["string", "null"],
        description: "Why it is not verified, or null when it is.",
      },
    },
  },
  Webhook: {
    type: "object",
    additionalProperties: false,
    required: Object.keys(WEBHOOK_ANSWER),
    properties: WEBHOOK_ANSWER,
  },
  WebhookCreated: {
    type: "object",
    additionalProperties: false,
    required: [...Object.keys(WEBHOOK_ANSWER), "secret"],
    properties: {
      ...WEBHOOK_ANSWER,
      secret: {
        type: "string",
        description: "Signs every delivery. Shown this once.",
      },
    },
  },
  WebhookPage: {
    type: "object",
    additionalProperties: false,
    required: ["webhooks"],
    properties: {
      webhooks: { type: "array", items: schemaRef("Webhook") },
    },
  },
  WebhookCreateRequest: {
    type: "object",
    required: ["url"],
    properties: WEBHOOK_REQUEST,
  },
  WebhookUpdateRequest: {
    type: "object",
    properties: {
      active: { type: "boolean", description: "False pauses, true resumes." },
      ...WEBHOOK_REQUEST,
    },
  },
  ScanComparison: {
    type: "object",
    additionalProperties: false,
    required: [
      "before",
      "after",
      "counts",
      "added",
      "removed",
      "changed",
      "unchanged",
    ],
    properties: {
      before: schemaRef("ComparedScan"),
      after: schemaRef("ComparedScan"),
      counts: {
        type: "object",
        additionalProperties: false,
        required: ["added", "removed", "changed", "unchanged"],
        properties: {
          added: { type: "integer" },
          removed: { type: "integer" },
          changed: { type: "integer" },
          unchanged: { type: "integer" },
        },
      },
      added: { type: "array", items: schemaRef("ComparedFinding") },
      removed: { type: "array", items: schemaRef("ComparedFinding") },
      changed: { type: "array", items: schemaRef("ComparedFinding") },
      unchanged: { type: "array", items: schemaRef("ComparedFinding") },
    },
  },
  ComparedScan: {
    type: "object",
    additionalProperties: false,
    required: ["id", "url", "scannedAt", "findingsCount", "incomplete"],
    properties: {
      id: { type: "string" },
      url: { type: "string" },
      scannedAt: { type: "string", format: "date-time" },
      findingsCount: { type: "integer" },
      incomplete: {
        type: "boolean",
        description: "The scan could not read everything it set out to.",
      },
    },
  },
  ComparedFinding: {
    type: "object",
    additionalProperties: false,
    required: ["title", "severity"],
    properties: {
      id: {
        type: "string",
        description: "Left out for scans from before findings had ids.",
      },
      title: { type: "string" },
      severity: { type: "string", enum: SEVERITY_ORDER },
      previousSeverity: {
        type: "string",
        enum: SEVERITY_ORDER,
        description: "Only in `changed`: what it was in the older scan.",
      },
    },
  },
  FindingUpdateRequest: {
    type: "object",
    additionalProperties: false,
    required: ["status"],
    properties: {
      status: { type: "string", enum: REMEDIATION_STATUSES },
      note: {
        type: ["string", "null"],
        maxLength: 2000,
        description: "Left out keeps the stored one, null clears it.",
      },
      assignee: {
        type: ["string", "null"],
        maxLength: 120,
        description: "Left out keeps the stored one, null clears it.",
      },
      dueAt: {
        type: ["string", "null"],
        description:
          "A date, or a date and time with its offset. Left out keeps the stored one, null clears it.",
        example: "2027-01-31",
      },
    },
  },
  FindingTracking: {
    type: "object",
    additionalProperties: false,
    required: ["findingId", "status", "note", "assignee", "dueAt", "updatedAt"],
    properties: {
      findingId: { type: "string" },
      status: { type: "string", enum: REMEDIATION_STATUSES },
      note: { type: ["string", "null"] },
      assignee: { type: ["string", "null"] },
      dueAt: { type: ["string", "null"], format: "date-time" },
      updatedAt: { type: ["string", "null"], format: "date-time" },
    },
  },
  WebhookDeliveryPage: {
    type: "object",
    additionalProperties: false,
    required: ["deliveries"],
    properties: {
      deliveries: { type: "array", items: schemaRef("WebhookDelivery") },
    },
  },
  WebhookDelivery: {
    type: "object",
    additionalProperties: false,
    required: ["id", "event", "httpStatus", "attemptedAt"],
    properties: {
      id: { type: "integer" },
      event: { type: "string" },
      httpStatus: {
        type: ["integer", "null"],
        description: "Null when no answer came.",
      },
      attemptedAt: { type: "string", format: "date-time" },
    },
  },
  BadgeOptions: BADGE_OPTIONS,
  Badge: {
    type: "object",
    additionalProperties: false,
    required: [
      "token",
      "url",
      "scope",
      "options",
      "preset",
      "imageUrl",
      "reportUrl",
      "createdAt",
    ],
    properties: {
      token: { type: "string" },
      url: { type: "string", description: "The scanned address it follows." },
      scope: BADGE_SCOPE,
      options: {
        oneOf: [schemaRef("BadgeOptions"), { type: "null" }],
        description: "Null for the original badge look.",
      },
      preset: {
        type: ["string", "null"],
        enum: [...Object.keys(BADGE_PRESETS), "custom", null],
        description:
          "The ready-made look the options match, `custom` when they match none, or null for the original badge.",
      },
      imageUrl: { type: "string", description: "The image to embed." },
      reportUrl: {
        type: "string",
        description: "The public report to link it to.",
      },
      createdAt: { type: "string", format: "date-time" },
    },
  },
  BadgePage: {
    type: "object",
    additionalProperties: false,
    required: ["badges", "limit", "truncated"],
    properties: {
      badges: { type: "array", items: schemaRef("Badge") },
      limit: { type: "integer", description: "The most badges it lists." },
      truncated: { type: "boolean", description: "There are more than that." },
    },
  },
  BadgeCreateRequest: {
    type: "object",
    required: ["url"],
    properties: {
      url: {
        type: "string",
        description: "The address of a site you have scanned.",
        example: "https://example.com",
      },
    },
  },
  BadgeUpdateRequest: {
    type: "object",
    properties: {
      scope: BADGE_SCOPE,
      options: {
        oneOf: [schemaRef("BadgeOptions"), { type: "null" }],
        description:
          "The whole look, not only what changes. Null goes back to the original badge.",
      },
    },
  },
  DemoScanRequest: {
    type: "object",
    required: ["url"],
    properties: {
      url: {
        type: "string",
        description: "An http or https URL.",
        example: "https://example.com",
      },
    },
  },
  DemoScanResult: {
    type: "object",
    required: [
      "url",
      "scannedAt",
      "duration",
      "findings",
      "summary",
      "remaining",
      "limit",
    ],
    properties: {
      url: { type: "string" },
      scannedAt: { type: "string", format: "date-time" },
      duration: {
        type: "integer",
        minimum: 0,
        description: "Milliseconds.",
      },
      findings: { type: "array", items: { type: "object" } },
      summary: { type: "object" },
      responseHeaders: { type: "object" },
      incomplete: {
        type: "array",
        items: { type: "string" },
        description: "Areas that were not checked. Absent when all of it ran.",
      },
      subdomains: { type: "object" },
      remaining: {
        type: "integer",
        minimum: 0,
        description: "Demo scans this visitor has left.",
      },
      limit: { type: "integer", minimum: 0 },
    },
  },
  FindingTypes: {
    type: "object",
    required: ["success", "count", "categories", "data"],
    properties: {
      success: { type: "boolean", const: true },
      count: { type: "integer", minimum: 0 },
      categories: {
        type: "object",
        additionalProperties: { type: "integer", minimum: 0 },
      },
      data: {
        type: "array",
        items: {
          type: "object",
          required: ["id", "type", "title", "category", "severity"],
          properties: {
            id: { type: "string" },
            type: { type: "string" },
            title: { type: "string" },
            category: { type: "string" },
            severity: {
              type: "string",
              enum: ["critical", "high", "medium", "low", "info"],
            },
            description: { type: "string" },
            idPrefix: {
              type: "string",
              description:
                "Live probes only: every finding of the check has an id starting with this and `--`.",
            },
            emitted: {
              type: "boolean",
              const: false,
              description:
                "Present on a write-up entry that no scan reports under its own id.",
            },
            emittedAs: {
              type: "array",
              items: { type: "string" },
              description: "The check ids a scan reports for it instead.",
            },
          },
        },
      },
    },
  },
  ApiHealth: {
    type: "object",
    required: ["status", "api", "clients"],
    properties: {
      status: { type: "string", enum: ["ok", "degraded"] },
      api: {
        type: "object",
        required: ["current", "supported", "deprecated"],
        properties: {
          current: { type: "string" },
          supported: { type: "array", items: { type: "string" } },
          deprecated: {
            type: "array",
            items: {
              type: "object",
              required: ["version", "sunset"],
              properties: {
                version: { type: "string" },
                sunset: { type: "string" },
              },
            },
          },
        },
      },
      clients: {
        type: "object",
        additionalProperties: {
          type: "object",
          required: ["minimum", "latest"],
          properties: {
            minimum: { type: "string" },
            latest: { type: "string" },
          },
        },
      },
    },
  },
};

const RATE_LIMIT_HEADER = (description: string, schema: Json) => ({
  description,
  schema,
});

/**
 * The session cookie's name over HTTPS and without it. Passed in by
 * lib/api/openapi-spec.ts, one of the few files allowed to spell it
 * (tests/repo/set-cookie-sites.test.ts).
 */
export interface SessionCookieNames {
  name: string;
  plainName: string;
}

const TARGET_TYPE = { type: "string", enum: [...TARGET_TYPES] };

/** The target keys of a scan result, added to Scan and AuthenticatedScan. */
const SCAN_TARGET_PROPERTIES: Record<string, Json> = {
  target: {
    type: "object",
    description: `What the scanner took the target to be, from the first response it fetched, without an extra request. Absent on a scan stored before 4.0.0. Only a type given in the request, or one detected with a confidence of ${HIGH_CONFIDENCE} or more, changes which checks run; below that every check runs and the type is a suggestion.`,
    properties: {
      type: TARGET_TYPE,
      confidence: {
        type: "integer",
        minimum: 0,
        maximum: 100,
        description: "How sure the scanner is of the type.",
      },
      label: {
        type: "string",
        enum: ["high", "medium", "low"],
        description: "The confidence as a word.",
      },
      source: {
        type: "string",
        enum: ["detected", "user"],
        description:
          "`user` when the type was given in the request or changed after the scan, `detected` when the scanner chose it.",
      },
      detected: {
        type: "object",
        description:
          "The scanner's own answer, kept when a person chose the type. Absent otherwise.",
        properties: {
          type: TARGET_TYPE,
          confidence: { type: "integer", minimum: 0, maximum: 100 },
        },
      },
      evidence: {
        type: "array",
        description: "What in the response pointed to the type.",
        items: {
          type: "object",
          properties: {
            signal: { type: "string" },
            detail: { type: "string" },
          },
        },
      },
    },
  },
  notApplicable: {
    type: "array",
    description:
      "Findings that do not apply to this type of target, for example a missing Content-Security-Policy on a JSON API that no browser renders as a page. They are not in `findings` and do not count toward the grade, the counts or alerts. Changing the type brings them back without a new scan.",
    items: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        reason: { type: "string", description: "Why it does not apply." },
      },
    },
  },
};

const API_QUALITY_ITEM_IDS = Object.keys(API_QUALITY_WEIGHTS);

/** result_meta.apiQuality, as lib/scanner/api-quality stores it. */
const API_QUALITY_PROPERTIES: Record<string, Json> = {
  apiQuality: {
    type: "object",
    description: `Whether an API is well built, on a scan of a REST, GraphQL, OpenAPI-described or gRPC-web API only: ${API_QUALITY_ITEM_IDS.length} items such as authentication, rate limits, CORS, error format and HTTPS, with an A to F grade of their own. It does not affect the grade: siteGrade, dangerScore, the badge and a CI gate read the security findings only. Items that were not checked or do not apply are left out of the score, and fewer than ${MIN_CHECKED_ITEMS} checked items give no grade. Absent on any other target.`,
    properties: {
      version: {
        type: "integer",
        description: `The report's format, ${API_QUALITY_VERSION} today.`,
      },
      grade: {
        type: ["string", "null"],
        enum: [...GRADE_THRESHOLDS.map(([g]) => g), null],
        description: "Null when too few items were checked to grade.",
      },
      score: {
        type: ["integer", "null"],
        minimum: 0,
        maximum: 100,
      },
      note: {
        type: "string",
        description: `"${NOT_ENOUGH_TO_GRADE}", or which failed items capped the grade at ${CAPPED_GRADE}.`,
      },
      items: {
        type: "array",
        items: {
          type: "object",
          properties: {
            id: {
              type: "string",
              enum: API_QUALITY_ITEM_IDS,
            },
            title: { type: "string" },
            explanation: {
              type: "string",
              description: "What the item measures and why it matters.",
            },
            fixSteps: { type: "array", items: { type: "string" } },
            status: { type: "string", enum: [...API_QUALITY_STATUSES] },
            evidence: {
              type: "array",
              items: { type: "string" },
              description: "What the scanner saw, one line each.",
            },
            why: {
              type: "string",
              description:
                "Why the item was not checked or does not apply. Absent otherwise.",
            },
            confidence: { type: "integer", minimum: 0, maximum: 100 },
            label: { type: "string", enum: ["high", "medium", "low"] },
          },
        },
      },
    },
  },
};

const FINDING_ITEMS = {
  findings: { items: schemaRef("Finding") },
  ...SCAN_TARGET_PROPERTIES,
  ...API_QUALITY_PROPERTIES,
};

const HISTORY_ROW_TARGET = {
  targetType: {
    type: ["string", "null"],
    enum: [...TARGET_TYPES, null],
    description:
      "The scan's target type, or null for a scan the scanner could not or did not classify (an older scan, a single-page scan behind a login, a raw IP or non-HTTP target), and for a repository scan. `unknown` is a scan it read but could not tell apart.",
  },
};

function components(sessionCookie: SessionCookieNames): Json {
  const scanCreate = annotated(
    V4_SCHEMAS.ScanCreateRequest,
    SCAN_REQUEST_NOTES,
  );
  return {
    securitySchemes: {
      apiKey: {
        type: "http",
        scheme: "bearer",
        description:
          "An API key from Profile > Developer > API Keys, sent as `Authorization: Bearer <key>`. A key carries scopes (" +
          ALL_API_KEY_SCOPES.join(", ") +
          "), and each operation names the one it needs. Only a SHA-256 digest of a key is stored, so the key is shown once, when it is created, and cannot be shown again.",
      },
      cookieAuth: {
        type: "apiKey",
        in: "cookie",
        name: sessionCookie.name,
        description: `The web app's session cookie, set by signing in. A request that carries it must also pass the CSRF check the web app makes. An install running without HTTPS drops the prefix and names it ${sessionCookie.plainName}.`,
      },
    },
    parameters: {
      ScanId: {
        name: "id",
        in: "path",
        required: true,
        schema: { type: "string", pattern: "^[0-9a-f]{32}$" },
        description:
          "A scan id, 32 lowercase hex characters. Any other form is a 400 with code INVALID_ID.",
      },
    },
    headers: {
      "Retry-After": {
        description: "Seconds to wait before trying again.",
        schema: { type: "integer", minimum: 1 },
      },
      "WWW-Authenticate": {
        description: `Always \`${WWW_AUTHENTICATE_BEARER}\`.`,
        schema: { type: "string" },
      },
      Location: {
        description: "Where to poll the new scan: GET /scan/status/{id}.",
        schema: { type: "string" },
      },
      "X-RateLimit-Limit": RATE_LIMIT_HEADER(
        "The API key's request budget. Left out when it is unlimited.",
        { type: "integer", minimum: 0 },
      ),
      "X-RateLimit-Remaining": RATE_LIMIT_HEADER(
        "Requests the key has left in its budget. Left out when it is unlimited.",
        { type: "integer", minimum: 0 },
      ),
      "X-RateLimit-Used": RATE_LIMIT_HEADER(
        "Requests the key has made in the current window.",
        { type: "integer", minimum: 0 },
      ),
      "X-RateLimit-Reset": RATE_LIMIT_HEADER(
        "When the oldest request leaves the key's rolling window.",
        { type: "string", format: "date-time" },
      ),
      "X-RateLimit-Policy": RATE_LIMIT_HEADER(
        "The window the budget is counted over.",
        { type: "string" },
      ),
      "RateLimit-Policy": {
        description:
          "The limit on calls from one address, as the IETF RateLimit header fields draft writes it: `q` calls per `w` seconds. Left out when the limit could not be counted.",
        schema: { type: "string" },
        example: '"per-ip";q=60;w=60',
      },
      RateLimit: {
        description:
          "What is left of that limit: `r` calls for the next `t` seconds.",
        schema: { type: "string" },
        example: '"per-ip";r=59;t=42',
      },
    },
    responses: Object.fromEntries(
      Object.entries(ERROR_RESPONSES).map(([name, response]) => [
        name,
        { ...response, ...json(schemaRef("Error")) },
      ]),
    ),
    schemas: {
      ...V4_SCHEMAS,
      Scan: annotated(V4_SCHEMAS.Scan, FINDING_ITEMS),
      AuthenticatedScan: annotated(V4_SCHEMAS.AuthenticatedScan, FINDING_ITEMS),
      ScanCreateRequest: scanCreate,
      CrawlCreateRequest: annotated(V4_SCHEMAS.CrawlCreateRequest, {
        ...SCAN_REQUEST_NOTES,
        urls: {
          description:
            "The pages to scan, usually picked from POST /scan/crawl/discover. Leave it out to let the crawler choose.",
        },
        // The handler takes the login block too; the v4 schema leaves it out.
        auth: schemaRef("ScanAuth"),
      }),
      HistoryRow: annotated(V4_SCHEMAS.HistoryRow, HISTORY_ROW_TARGET),
      HistoryPage: annotated(V4_SCHEMAS.HistoryPage, {
        scans: { items: annotated(V4_SCHEMAS.HistoryRow, HISTORY_ROW_TARGET) },
        type: {
          type: ["string", "null"],
          description: "The type filter the list was narrowed to, or null.",
        },
      }),
      ...PASS_THROUGH_SCHEMAS,
    },
  };
}

export function buildV4Document(
  baseUrl: string,
  sessionCookie: SessionCookieNames,
): Json {
  return {
    openapi: "3.1.0",
    info: {
      title: `${APP_NAME} API`,
      version: V4_CONTRACT_REVISION,
      "x-app-version": APP_VERSION,
      description:
        "Run vulnerability scans and read their results over HTTP, with the same engine as the web app. Authenticate with an API key from Profile > Developer > API Keys. Every error is the Error object: branch on `code`, and treat a code you do not know as the generic one for its HTTP status. Ignore fields you do not know; new ones can appear in any release of v4.",
      license: { name: "GPL-3.0" },
    },
    // Relative first, so a client resolves it against the instance it fetched
    // the document from, whatever URL that instance was told it has.
    // ref: AUDIT-014#apidoc-03
    servers: [
      {
        url: PREFIX.V4,
        description: "This deployment, relative to where this spec is served",
      },
      {
        url: `${baseUrl}${PREFIX.V4}`,
        description: "The absolute URL this deployment is configured with",
      },
    ],
    tags: [
      { name: "Scans", description: "Start scans and follow them." },
      { name: "History", description: "Past scans and their reports." },
      { name: "Account", description: "The API key and its account." },
      { name: "System", description: "Catalogues and this document." },
      {
        name: "Permanent URLs",
        description: `Addresses outside ${PREFIX.V4} that keep working whatever API version is current.`,
      },
    ],
    paths: paths(),
    components: components(sessionCookie),
  };
}
