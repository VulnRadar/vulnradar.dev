/**
 * JSON Schemas (2020-12, the dialect OpenAPI 3.1 uses) for the API v4
 * resources. Plain data: the v4 OpenAPI document places them under
 * components.schemas, and the adapter tests validate every adapter output
 * against them, so the document, the types in ../public-types.ts and what the
 * server sends cannot drift apart unnoticed.
 *
 * Resources are closed (additionalProperties: false), which is how the tests
 * catch a key an adapter should not send. Payloads that are data rather than
 * schema (findings, response headers, DNS records, the port, threat and
 * software panels) are described as objects and nothing more: v4 passes them
 * through byte for byte. Property names are camelCase, with no underscores
 * (tests/lib/api/v4/adapters/schemas.test.ts).
 *
 * Nested resources are inlined rather than referenced, so each schema stands
 * alone; the document builder may swap an inlined copy for a $ref.
 */
import { ERROR_CODE_NAMES } from "@/lib/api/error-codes";
import { PLAN_LIMIT_FIELDS } from "@/lib/api/v4/adapters/plan-limits";
import { ACCESS_REFUSAL_CODES } from "@/lib/scanner/access-refusal-codes";
import { FAILURE_KINDS } from "@/lib/scanner/failure-kinds";
import { TARGET_TYPES } from "@/lib/scanner/target-type";
import { CHOOSABLE_TARGET_TYPES } from "@/lib/scanner/target-type-choice";

type Schema = Readonly<Record<string, unknown>>;

const SCAN_ID: Schema = {
  type: "string",
  pattern: "^[0-9a-f]{32}$",
  description: "A scan id: 32 lowercase hex characters.",
};
const NULLABLE_SCAN_ID: Schema = { ...SCAN_ID, type: ["string", "null"] };
const TIMESTAMP: Schema = { type: "string", format: "date-time" };
const COUNT: Schema = { type: "integer", minimum: 0 };
const UNLIMITED_OR_COUNT: Schema = {
  type: ["integer", "null"],
  minimum: 0,
  description: "Null means unlimited.",
};
const DATA_OBJECT: Schema = { type: "object" };
const STRINGS: Schema = { type: "array", items: { type: "string" } };
const SCAN_JOB_STATUS: Schema = {
  type: "string",
  enum: ["pending", "running", "completed", "failed"],
};

export const ErrorCodeSchema: Schema = {
  type: "string",
  enum: [...ERROR_CODE_NAMES],
  description:
    "Machine-readable error code. Treat a code you do not know as the generic code of the HTTP status.",
};

export const ErrorSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["error", "code", "requestId"],
  properties: {
    error: { type: "string", description: "A sentence for a person." },
    code: ErrorCodeSchema,
    requestId: {
      type: "string",
      description: "The x-request-id of the failing request.",
    },
    details: { type: "object" },
  },
};

const QUOTA_WINDOW: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["limit", "used", "remaining", "resetsAt"],
  properties: {
    limit: UNLIMITED_OR_COUNT,
    used: COUNT,
    remaining: UNLIMITED_OR_COUNT,
    resetsAt: TIMESTAMP,
  },
};

export const QuotaSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["scans", "requests"],
  properties: {
    scans: {
      ...QUOTA_WINDOW,
      description: "The plan's daily scans. Resets at the next 00:00 UTC.",
    },
    requests: {
      anyOf: [QUOTA_WINDOW, { type: "null" }],
      description:
        "The API key's request budget, a rolling 24 hours. Null without a key.",
    },
  },
};

const SUMMARY: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    critical: COUNT,
    high: COUNT,
    medium: COUNT,
    low: COUNT,
    info: COUNT,
    total: COUNT,
  },
};

const TAG: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["tag", "source"],
  properties: {
    tag: { type: "string" },
    source: { type: "string", enum: ["auto", "user"] },
  },
};

const FINDINGS: Schema = { type: "array", items: DATA_OBJECT };

export const ScanOutcomeSchema: Schema = {
  type: "string",
  enum: ["complete", "partial", "blocked", "unreachable"],
  description:
    "Whether the scan looked at what it was asked to. blocked: the site refused the scanner or showed it a bot challenge. unreachable: the page could not be fetched. partial: some areas, listed in incomplete, were not checked. Only complete means a clean result is a clean site.",
};

const CRAWL_PAGE: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["url", "findings", "findingsCount", "summary", "duration"],
  properties: {
    url: { type: "string" },
    findings: FINDINGS,
    findingsCount: COUNT,
    summary: SUMMARY,
    duration: COUNT,
  },
};

const CRAWL: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["pagesDiscovered", "pagesScanned", "pages"],
  properties: {
    pagesDiscovered: COUNT,
    pagesScanned: COUNT,
    pagesSkipped: COUNT,
    pagesUnreachable: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["url", "reason"],
        properties: { url: { type: "string" }, reason: { type: "string" } },
      },
    },
    pages: { type: "array", items: CRAWL_PAGE },
  },
};

const SCAN_PROPERTIES = {
  id: SCAN_ID,
  url: { type: "string" },
  scannedAt: TIMESTAMP,
  duration: { ...COUNT, description: "Milliseconds." },
  summary: SUMMARY,
  findings: FINDINGS,
  responseHeaders: {
    type: "object",
    additionalProperties: { type: "string" },
  },
  tags: { type: "array", items: TAG },
  notes: { type: "string", description: "History detail only." },
  authenticated: { type: "boolean" },
  isPublic: { type: "boolean", description: "History detail only." },
  teamIds: {
    type: "array",
    items: { type: "integer" },
    description: "History detail only.",
  },
  checksRun: COUNT,
  checksErrored: COUNT,
  // getDangerScore answers 0 for a scan with no findings.
  dangerScore: { type: "number", minimum: 0, maximum: 10 },
  siteGrade: {
    type: "string",
    enum: ["A+", "A", "B", "C", "D", "F"],
    description:
      "Absent when the scan did not check everything the grade needs.",
  },
  gradeRules: {
    type: "object",
    required: ["broken", "unchecked"],
    properties: {
      version: { type: "string" },
      broken: STRINGS,
      unchecked: STRINGS,
    },
    description:
      "Ids of the grade rules that do not hold, and of those this scan could not check. What each rule asks is on /baseline.",
  },
  engineConfidence: { type: "number", minimum: 0, maximum: 100 },
  sslGrade: { type: "string" },
  incomplete: {
    ...STRINGS,
    description: "Areas that were not checked. Absent when everything ran.",
  },
  pageUnreachable: {
    type: "object",
    required: ["code", "message"],
    properties: {
      code: { type: "string" },
      message: { type: "string" },
      redirectHost: { type: "string" },
    },
  },
  redirect: DATA_OBJECT,
  dnsRecords: DATA_OBJECT,
  subdomains: DATA_OBJECT,
  portScan: DATA_OBJECT,
  portScanSkipped: { type: "boolean" },
  subdomainsSkipped: { type: "boolean" },
  threatIntel: DATA_OBJECT,
  softwareInventory: DATA_OBJECT,
  screenshot: {
    type: "object",
    additionalProperties: false,
    required: ["width", "height", "capturedAt"],
    properties: {
      width: COUNT,
      height: COUNT,
      capturedAt: TIMESTAMP,
    },
    description:
      "A reference to the page screenshot. The image itself is not part of the v4 API.",
  },
  aiSummary: { type: "string" },
  diffAgainst: {
    type: "object",
    additionalProperties: false,
    required: ["newIds", "fixedIds"],
    properties: {
      newIds: STRINGS,
      fixedIds: STRINGS,
      previousScannedAt: TIMESTAMP,
    },
  },
  authReport: DATA_OBJECT,
  crawl: CRAWL,
  crawlPage: {
    type: "object",
    additionalProperties: false,
    required: ["crawlId"],
    properties: { crawlId: NULLABLE_SCAN_ID },
    description:
      "Set on the saved result of one page of a crawl. Only page checks ran on it: the DNS, TLS, email and reputation checks ran once for the host and are on the scan crawlId names, so this one has no siteGrade or dangerScore.",
  },
  target: {
    type: "object",
    properties: {
      type: { type: "string", enum: [...TARGET_TYPES] },
      confidence: { type: "integer", minimum: 0, maximum: 100 },
      label: { type: "string", enum: ["high", "medium", "low"] },
      source: { type: "string", enum: ["detected", "user"] },
      detected: {
        type: "object",
        properties: {
          type: { type: "string", enum: [...TARGET_TYPES] },
          confidence: { type: "integer", minimum: 0, maximum: 100 },
        },
      },
      evidence: {
        type: "array",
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
    items: {
      type: "object",
      properties: {
        id: { type: "string" },
        title: { type: "string" },
        reason: { type: "string" },
      },
    },
  },
  apiQuality: DATA_OBJECT,
  outcome: ScanOutcomeSchema,
  outcomeReason: { type: "string" },
} as const;

const SCAN_REQUIRED = [
  "id",
  "url",
  "scannedAt",
  "duration",
  "summary",
  "findings",
];

export const ScanSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: SCAN_REQUIRED,
  properties: SCAN_PROPERTIES,
};

export const AuthenticatedScanSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: [...SCAN_REQUIRED, "outcome", "persisted"],
  properties: {
    ...SCAN_PROPERTIES,
    id: { ...NULLABLE_SCAN_ID, description: "Null when nothing was saved." },
    persisted: { type: "boolean" },
  },
};

export const ScanStatusSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "status",
    "currentCategory",
    "categoriesCompleted",
    "categoriesTotal",
    "elapsedMs",
  ],
  properties: {
    id: SCAN_ID,
    status: SCAN_JOB_STATUS,
    currentCategory: { type: ["string", "null"] },
    categoriesCompleted: COUNT,
    categoriesTotal: COUNT,
    elapsedMs: COUNT,
    partialFindings: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["severity", "title"],
        properties: {
          severity: {
            type: "string",
            enum: ["critical", "high", "medium", "low", "info"],
          },
          title: { type: "string" },
        },
      },
    },
    crawlProgress: {
      type: "object",
      additionalProperties: false,
      required: ["pages"],
      properties: {
        pages: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["url", "state"],
            properties: {
              url: { type: "string" },
              state: {
                type: "string",
                enum: ["waiting", "scanning", "done", "unread"],
              },
              findingsCount: COUNT,
            },
          },
        },
        firstResult: {
          ...CRAWL_PAGE,
          description: "The first page to finish.",
        },
      },
      description:
        "A running crawl only, page by page. May be absent, for instance right after a restart.",
    },
    result: ScanSchema,
    errorMessage: { type: "string" },
    failureKind: { type: "string", enum: [...FAILURE_KINDS] },
    outcome: ScanOutcomeSchema,
    outcomeReason: { type: "string" },
  },
};

export const ScanCreatedSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "status"],
  properties: {
    id: SCAN_ID,
    status: { type: "string", const: "pending" },
    quota: QuotaSchema,
  },
};

export const ScanCancelledSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["id", "status", "failureKind"],
  properties: {
    id: SCAN_ID,
    status: { type: "string", const: "failed" },
    failureKind: { type: "string", const: "cancelled" },
  },
};

const HISTORY_ROW: Schema = {
  type: "object",
  additionalProperties: false,
  required: [
    "id",
    "url",
    "summary",
    "findingsCount",
    "duration",
    "scannedAt",
    "source",
    "status",
    "errorMessage",
    "incomplete",
    "tags",
    "targetType",
    "crawlPage",
  ],
  properties: {
    id: SCAN_ID,
    url: { type: "string" },
    summary: SUMMARY,
    findingsCount: COUNT,
    duration: COUNT,
    scannedAt: TIMESTAMP,
    source: { type: "string" },
    status: SCAN_JOB_STATUS,
    errorMessage: { type: ["string", "null"] },
    incomplete: { type: "boolean" },
    tags: { type: "array", items: TAG },
    targetType: { type: ["string", "null"], enum: [...TARGET_TYPES, null] },
    crawlPage: {
      type: "boolean",
      description:
        "One page of a crawl: page checks only. The crawl has its own row.",
    },
  },
};

export const HistoryRowSchema: Schema = HISTORY_ROW;

export const HistoryPageSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: [
    "scans",
    "total",
    "matched",
    "q",
    "tag",
    "limit",
    "offset",
    "maxLimit",
    "truncated",
    "type",
  ],
  properties: {
    scans: { type: "array", items: HISTORY_ROW },
    total: COUNT,
    matched: COUNT,
    q: { type: ["string", "null"] },
    tag: { type: ["string", "null"] },
    limit: COUNT,
    offset: COUNT,
    maxLimit: COUNT,
    truncated: { type: "boolean" },
    type: {
      type: ["string", "null"],
      description: "The ?type= filter, or null.",
    },
  },
};

export const HistoryUpdateSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["notes", "isPublic", "teamIds"],
  properties: {
    notes: { type: ["string", "null"] },
    isPublic: { type: "boolean" },
    teamIds: { type: "array", items: { type: "integer" } },
  },
};

export const BulkResultSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["submitted", "queued", "failed", "skipped", "results"],
  properties: {
    submitted: {
      ...COUNT,
      description:
        "Every entry the request sent, including any that were not URLs.",
    },
    queued: COUNT,
    failed: COUNT,
    skipped: COUNT,
    results: {
      type: "array",
      items: {
        oneOf: [
          {
            type: "object",
            additionalProperties: false,
            required: ["url", "success", "id", "status"],
            properties: {
              url: { type: "string" },
              success: { const: true },
              id: SCAN_ID,
              status: { const: "pending" },
            },
          },
          {
            type: "object",
            additionalProperties: false,
            required: ["url", "success", "error", "code"],
            properties: {
              url: { type: "string" },
              success: { const: false },
              error: { type: "string" },
              code: ErrorCodeSchema,
              reasonCode: {
                type: "string",
                enum: [...ACCESS_REFUSAL_CODES],
                description:
                  "On a BLOCKED row, which kind of access rule refused it. RULES_UNAVAILABLE clears on its own, so that row may be sent again; the others will not change.",
              },
            },
          },
        ],
      },
    },
  },
};

export const ReputationSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: [
    "known",
    "host",
    "dangerScore",
    "verdict",
    "severityCounts",
    "lastScannedAt",
    "scanId",
    "matchType",
    "scannedUrl",
  ],
  properties: {
    known: { type: "boolean" },
    host: { type: "string" },
    dangerScore: { type: ["number", "null"] },
    verdict: {
      type: ["string", "null"],
      enum: ["safe", "caution", "unsafe", null],
    },
    severityCounts: {
      anyOf: [
        {
          type: "object",
          additionalProperties: false,
          required: ["critical", "high", "medium", "low", "info"],
          properties: {
            critical: COUNT,
            high: COUNT,
            medium: COUNT,
            low: COUNT,
            info: COUNT,
          },
        },
        { type: "null" },
      ],
    },
    lastScannedAt: { anyOf: [TIMESTAMP, { type: "null" }] },
    scanId: NULLABLE_SCAN_ID,
    matchType: { type: ["string", "null"], enum: ["exact", "host", null] },
    scannedUrl: { type: ["string", "null"] },
  },
};

export const VerifyResultSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["findings"],
  properties: {
    findings: FINDINGS,
    ai: DATA_OBJECT,
  },
};

export const MeSchema: Schema = {
  type: "object",
  additionalProperties: false,
  required: [
    "userId",
    "email",
    "name",
    "plan",
    "role",
    "totpEnabled",
    "twoFactorMethod",
    "avatarUrl",
    "scansPrivateByDefault",
    "bulkScanUrls",
    "key",
  ],
  properties: {
    userId: { type: "integer" },
    email: { type: "string" },
    name: { type: ["string", "null"] },
    plan: { type: "string" },
    role: { type: "string" },
    totpEnabled: { type: "boolean" },
    twoFactorMethod: { type: ["string", "null"] },
    avatarUrl: {
      type: ["string", "null"],
      description: "A relative path. Resolve it against the API host.",
    },
    scansPrivateByDefault: { type: "boolean" },
    bulkScanUrls: UNLIMITED_OR_COUNT,
    key: {
      type: "object",
      additionalProperties: false,
      required: ["id", "name", "scopes"],
      properties: {
        id: { type: "integer" },
        name: { type: ["string", "null"] },
        scopes: STRINGS,
      },
    },
    quota: {
      ...QuotaSchema,
      description: "Absent when the figures could not be read.",
    },
  },
};

const TEAM_IDS: Schema = { type: "array", items: { type: "integer" } };

export const ScanCreateRequestSchema: Schema = {
  type: "object",
  required: ["url"],
  properties: {
    url: { type: "string" },
    scanners: {
      type: ["array", "null"],
      items: { type: "string" },
      description: "Categories to run. Omit or send null for all of them.",
    },
    isPublic: { type: "boolean" },
    captureScreenshot: { type: "boolean" },
    portScan: { type: "boolean" },
    teamIds: TEAM_IDS,
    targetType: { type: "string", enum: ["auto", ...CHOOSABLE_TARGET_TYPES] },
  },
};

export const CrawlCreateRequestSchema: Schema = {
  ...ScanCreateRequestSchema,
  properties: {
    ...(ScanCreateRequestSchema.properties as Record<string, Schema>),
    urls: {
      ...STRINGS,
      description:
        "Pages chosen from a discover call. Without it the crawl finds its own.",
    },
  },
};

export const BulkCreateRequestSchema: Schema = {
  type: "object",
  required: ["urls"],
  properties: {
    urls: { ...STRINGS, minItems: 1 },
    isPublic: { type: "boolean" },
    teamIds: TEAM_IDS,
  },
};

export const VerifyRequestSchema: Schema = {
  type: "object",
  required: ["scanId"],
  properties: {
    scanId: SCAN_ID,
    findingId: {
      type: "string",
      minLength: 1,
      description:
        "Check only this finding of the scan, and leave the others as they are. An id that is not in the scan answers 404.",
    },
  },
};

/** Every v4 schema by the name the OpenAPI document gives it. */
const PLAN_LIMITS: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["plans"],
  properties: {
    plans: {
      type: "object",
      additionalProperties: {
        type: "object",
        additionalProperties: false,
        required: PLAN_LIMIT_FIELDS,
        properties: Object.fromEntries(
          PLAN_LIMIT_FIELDS.map((field) => [field, UNLIMITED_OR_COUNT]),
        ),
      },
    },
  },
};

export const V4_SCHEMAS = {
  PlanLimits: PLAN_LIMITS,
  Error: ErrorSchema,
  ErrorCode: ErrorCodeSchema,
  Quota: QuotaSchema,
  ScanOutcome: ScanOutcomeSchema,
  Scan: ScanSchema,
  AuthenticatedScan: AuthenticatedScanSchema,
  ScanStatus: ScanStatusSchema,
  ScanCreated: ScanCreatedSchema,
  ScanCancelled: ScanCancelledSchema,
  HistoryRow: HistoryRowSchema,
  HistoryPage: HistoryPageSchema,
  HistoryUpdate: HistoryUpdateSchema,
  BulkResult: BulkResultSchema,
  Reputation: ReputationSchema,
  VerifyResult: VerifyResultSchema,
  Me: MeSchema,
  ScanCreateRequest: ScanCreateRequestSchema,
  CrawlCreateRequest: CrawlCreateRequestSchema,
  BulkCreateRequest: BulkCreateRequestSchema,
  VerifyRequest: VerifyRequestSchema,
} as const satisfies Record<string, Schema>;

export type V4SchemaName = keyof typeof V4_SCHEMAS;
