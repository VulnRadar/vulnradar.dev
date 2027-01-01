/**
 * The API v4 wire types, for code that calls the API: the dashboard, docs
 * samples, tests. Client-safe: type imports only, so nothing here pulls a
 * server module into a browser bundle. The JSON Schemas in ./schemas describe
 * the same shapes and the adapters in ./adapters produce them; the adapter
 * tests validate every adapter output against the schemas.
 */
import type { ErrorCode } from "@/lib/api/error-codes";
import type { AccessRefusalCode } from "@/lib/scanner/access-refusal-codes";
import type { FailureKind } from "@/lib/scanner/failure-kinds";
import type { ScanAuthReport } from "@/lib/scanner/auth/types";
import type { PageUnreachable } from "@/lib/scanner/target-failure";
import type {
  ScanResult,
  Severity,
  TargetType,
  Vulnerability,
} from "@/lib/scanner/types";

export type V4ScanId = string;

export interface V4ApiError {
  error: string;
  code: ErrorCode;
  requestId: string;
  details?: Record<string, unknown>;
}

export interface V4QuotaWindow {
  /** Null means unlimited. */
  limit: number | null;
  used: number;
  /** Null means unlimited. */
  remaining: number | null;
  resetsAt: string;
}

export interface V4Quota {
  /** The plan's daily scans. Resets at the next 00:00 UTC. */
  scans: V4QuotaWindow;
  /** The key's request budget, a rolling 24 hours. Null without a key. */
  requests: V4QuotaWindow | null;
}

/** Each plan's limits by plan id. Null means unlimited. */
export interface V4PlanLimits {
  plans: Record<string, Record<string, number | null>>;
}

/**
 * Whether the scan looked at what it was asked to. "blocked" and
 * "unreachable" mean the page itself was never read, so a clean result is
 * not a clean site; "partial" means some named areas were not checked.
 */
export type V4ScanOutcome = "complete" | "partial" | "blocked" | "unreachable";

export interface V4ScanSummary {
  critical?: number;
  high?: number;
  medium?: number;
  low?: number;
  info?: number;
  total?: number;
}

export interface V4CrawlPage {
  url: string;
  findings: Vulnerability[];
  findingsCount: number;
  summary: V4ScanSummary;
  duration: number;
}

export interface V4Crawl {
  pagesDiscovered: number;
  pagesScanned: number;
  pagesSkipped?: number;
  pagesUnreachable?: { url: string; reason: string }[];
  pages: V4CrawlPage[];
}

/** A running crawl, page by page. */
export interface V4CrawlProgress {
  pages: {
    url: string;
    /** unread: the page could not be fetched, so it has no result. */
    state: "waiting" | "scanning" | "done" | "unread";
    findingsCount?: number;
  }[];
  /** The first page to finish. */
  firstResult?: V4CrawlPage;
}

export interface V4ScanDiff {
  newIds: string[];
  fixedIds: string[];
  previousScannedAt?: string;
}

export interface V4ScanTag {
  tag: string;
  source: "auto" | "user";
}

export interface V4Scan {
  id: V4ScanId;
  url: string;
  scannedAt: string;
  duration: number;
  summary: V4ScanSummary;
  findings: Vulnerability[];
  responseHeaders?: Record<string, string>;
  tags?: V4ScanTag[];
  /** History detail only. */
  notes?: string;
  authenticated?: boolean;
  isPublic?: boolean;
  teamIds?: number[];
  checksRun?: number;
  checksErrored?: number;
  dangerScore?: number;
  siteGrade?: ScanResult["siteGrade"];
  gradeRules?: ScanResult["gradeRules"];
  engineConfidence?: number;
  sslGrade?: string;
  incomplete?: string[];
  pageUnreachable?: PageUnreachable;
  redirect?: ScanResult["redirect"];
  dnsRecords?: ScanResult["dnsRecords"];
  subdomains?: ScanResult["subdomains"];
  /** The subdomain list was not ready yet, or could not be made. */
  subdomainsSkipped?: boolean;
  portScan?: ScanResult["portScan"];
  /** The port scan was asked for and did not run. */
  portScanSkipped?: boolean;
  threatIntel?: ScanResult["threatIntel"];
  softwareInventory?: ScanResult["softwareInventory"];
  screenshot?: { width: number; height: number; capturedAt: string };
  aiSummary?: string;
  diffAgainst?: V4ScanDiff;
  authReport?: ScanAuthReport;
  crawl?: V4Crawl;
  /**
   * Set on the saved result of one page of a crawl. Only page checks ran on
   * it: the DNS, TLS, email and reputation checks ran once for the host and
   * are on the crawl's own scan, so this one has no siteGrade or dangerScore.
   */
  crawlPage?: { crawlId: V4ScanId | null };
  /** Absent on a scan the scanner did not classify (an older scan, a single-page scan behind a login, a raw IP or non-HTTP target). */
  target?: {
    type: TargetType;
    confidence: number;
    label: "high" | "medium" | "low";
    source: "detected" | "user";
    evidence: { signal: string; detail: string }[];
    /** The scanner's own answer, when a person chose the type. */
    detected?: { type: TargetType; confidence: number };
  };
  /** Findings the target type set aside; none of them count. */
  notApplicable?: { id: string; title: string; reason: string }[];
  /** On an API target only. A separate grade that never changes the security grade. */
  apiQuality?: ScanResult["apiQuality"];
  /** Absent on a history scan that has not finished. */
  outcome?: V4ScanOutcome;
  /** Why the outcome is not "complete". Absent when it is. */
  outcomeReason?: string;
}

export type V4ScanJobStatus = "pending" | "running" | "completed" | "failed";

export interface V4ScanStatus {
  id: V4ScanId;
  status: V4ScanJobStatus;
  currentCategory: string | null;
  categoriesCompleted: number;
  categoriesTotal: number;
  elapsedMs: number;
  partialFindings?: { severity: Severity; title: string }[];
  /** A running crawl only. */
  crawlProgress?: V4CrawlProgress;
  result?: V4Scan;
  errorMessage?: string;
  failureKind?: FailureKind;
  /** Set once the scan has ended: from the result, or "unreachable" for a scan the target failed. */
  outcome?: V4ScanOutcome;
  outcomeReason?: string;
}

export interface V4ScanCreated {
  id: V4ScanId;
  status: "pending";
  quota?: V4Quota;
}

export interface V4ScanCancelled {
  id: V4ScanId;
  status: "failed";
  failureKind: "cancelled";
}

export interface V4AuthenticatedScan extends Omit<V4Scan, "id"> {
  /** Null when the result could not be saved. */
  id: V4ScanId | null;
  persisted: boolean;
}

export interface V4HistoryRow {
  id: V4ScanId;
  url: string;
  summary: V4ScanSummary;
  findingsCount: number;
  duration: number;
  scannedAt: string;
  source: string;
  status: V4ScanJobStatus;
  errorMessage: string | null;
  incomplete: boolean;
  tags: V4ScanTag[];
  /** Null for a scan the scanner did not classify, and for a repository scan. */
  targetType: TargetType | null;
  /** One page of a crawl: page checks only. The crawl has its own row. */
  crawlPage: boolean;
}

export interface V4HistoryPage {
  scans: V4HistoryRow[];
  total: number;
  matched: number;
  q: string | null;
  tag: string | null;
  limit: number;
  offset: number;
  maxLimit: number;
  truncated: boolean;
  /** The ?type= filter, or null. */
  type: string | null;
}

export interface V4HistoryUpdate {
  notes: string | null;
  isPublic: boolean;
  teamIds: number[];
}

export type V4BulkRow =
  | { url: string; success: true; id: V4ScanId; status: "pending" }
  | {
      url: string;
      success: false;
      error: string;
      code: ErrorCode;
      /** On a BLOCKED row: which kind of access rule refused it. */
      reasonCode?: AccessRefusalCode;
    };

export interface V4BulkResult {
  /** Every entry the request sent. */
  submitted: number;
  queued: number;
  failed: number;
  skipped: number;
  results: V4BulkRow[];
}

export interface V4Reputation {
  known: boolean;
  host: string;
  dangerScore: number | null;
  verdict: "safe" | "caution" | "unsafe" | null;
  severityCounts: Omit<Required<V4ScanSummary>, "total"> | null;
  lastScannedAt: string | null;
  scanId: V4ScanId | null;
  matchType: "exact" | "host" | null;
  scannedUrl: string | null;
}

export interface V4VerifyResult {
  findings: Vulnerability[];
  /** Whether the AI pass ran, and how far it got. */
  ai?: Record<string, unknown>;
}

export interface V4Me {
  userId: number;
  email: string;
  name: string | null;
  plan: string;
  role: string;
  totpEnabled: boolean;
  twoFactorMethod: string | null;
  /** A relative path; resolve it against the API host. */
  avatarUrl: string | null;
  scansPrivateByDefault: boolean;
  /** Null means unlimited. */
  bulkScanUrls: number | null;
  key: { id: number; name: string | null; scopes: string[] };
  /** Absent when the figures could not be read (owner decision D34). */
  quota?: V4Quota;
}

export interface V4ScanCreateRequest {
  url: string;
  scanners?: string[] | null;
  isPublic?: boolean;
  captureScreenshot?: boolean;
  portScan?: boolean;
  teamIds?: number[];
}

export interface V4CrawlCreateRequest extends V4ScanCreateRequest {
  /** Pages chosen from a discover call; the crawl discovers its own without it. */
  urls?: string[];
}

export interface V4BulkCreateRequest {
  urls: string[];
  isPublic?: boolean;
  teamIds?: number[];
}

export interface V4VerifyRequest {
  scanId: V4ScanId;
  /** Check only this finding; an id that is not in the scan answers 404. */
  findingId?: string;
}
