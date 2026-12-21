import { NextRequest, NextResponse } from "next/server";
import {
  planFeatureMessage,
  userHasPlanFeature,
} from "@/lib/billing/plan-limits";
import { ApiResponse, withErrorHandling } from "@/lib/api/api-utils";
import { versioned } from "@/lib/api/v4/wrap";
import { burstLimitedResponse } from "@/lib/api/rate-limit-response";
import { API_KEY_SCOPES } from "@/lib/api/api-key-scopes";
import { authenticateHistoryCaller, completeCall } from "@/lib/history/caller";
import { getScanResourceAccess } from "@/lib/teams/scan-teams";
import { checkRateLimit, RATE_LIMITS } from "@/lib/rate-limiting/rate-limit";
import { getSetting } from "@/lib/config/runtime-config";
import { resolveScanRow } from "@/lib/history/resolve-scan";
import { attachOwnerFindingState } from "@/lib/scanner/remediation-store";
import { gradeConfidence } from "@/lib/scanner/confidence";
import { severityCounts } from "@/lib/reports/severity-counts";
import { APP_SLUG } from "@/lib/config/constants";
import type { ScanResult, Vulnerability } from "@/lib/scanner/types";
import {
  generateSarifReport,
  type SarifReportOptions,
} from "@/lib/reports/sarif-report";
import { generateMarkdownReport } from "@/lib/reports/markdown-report";
import { generateComplianceReport } from "@/lib/reports/compliance-report";
import { generatePdfReport } from "@/lib/reports/pdf-report";
import { generateCsvReport, CSV_BOM } from "@/lib/reports/csv-report";

/**
 * GET /api/v3/history/[id]/report?format=sarif|pdf|md|compliance|csv|json
 *
 * Server-side report generation over a completed scan. The generators in
 * lib/reports/ are pure functions the UI already runs client-side; exposing
 * them here lets CI and API consumers pull a SARIF file (GitHub code scanning),
 * a PDF, a Markdown report, a CSV, or the compliance crosswalk
 * (PCI/SOC2/ISO/ASVS) without a browser. Same auth + access model as GET
 * /api/v3/history/[id]: a Bearer API key with scan:read, or a session cookie;
 * owner or team-read.
 *
 * TRIAGE. Two query parameters, both explicit, because the alternative is an
 * export that quietly disagrees with the dashboard or a CI gate that quietly
 * stops failing:
 *
 *   includeSuppressed=true  keep findings the owner marked a false positive.
 *                           Default false. Off is what the dashboard shows and
 *                           what the stored summary counts, and this route used
 *                           to list them while shipping a summary that excluded
 *                           them -- the same scan exported a different verdict
 *                           than it displayed.
 *   applyTriage=true        mark accepted-risk / won't-fix / false-positive
 *                           findings as SARIF `suppressions`, which GitHub
 *                           Code Scanning reads as "dismissed". Default false:
 *                           turning this on by default would silently stop a
 *                           pipeline failing on a critical somebody accepted
 *                           months ago.
 *
 * CONFIDENCE. minConfidence=<0..99> (default 0, every finding) leaves out
 * findings whose grade confidence is under it, and the answer says how many
 * as `excludedLowConfidence`. It reads the grade confidence, never the score
 * the finding shows: a CI gate is a decision, and the shown score moves with
 * the AI verdict and the re-check, which the scanned site can steer (owner
 * decision T2).
 *
 * Whatever those resolve to, `summary` is recomputed from the findings
 * actually being exported, so the header and the list can never disagree.
 */

const FORMATS = [
  "json",
  "sarif",
  "pdf",
  "md",
  "markdown",
  "compliance",
  "csv",
] as const;
type ReportFormat = (typeof FORMATS)[number];

/** Query flags are opt-in: only an explicit true/1/yes turns one on. */
function flag(request: NextRequest, name: string): boolean {
  const raw = request.nextUrl.searchParams.get(name);
  if (raw === null) return false;
  return ["1", "true", "yes"].includes(raw.toLowerCase());
}

const MAX_MIN_CONFIDENCE = 99;

/** 0 when absent; null when it is not a whole number from 0 to 99. */
function minConfidenceOf(request: NextRequest): number | null {
  const raw = request.nextUrl.searchParams.get("minConfidence");
  if (raw === null) return 0;
  if (!/^\d+$/.test(raw)) return null;
  const value = Number(raw);
  return value <= MAX_MIN_CONFIDENCE ? value : null;
}

function scanNotFound(request: Request): NextResponse {
  return ApiResponse.fail({
    code: "SCAN_NOT_FOUND",
    message: "Scan not found",
    status: 404,
    request,
  });
}

function fileBase(url: string): string {
  let host = "scan";
  try {
    // The name goes inside filename="..." unescaped, and a WHATWG hostname may
    // hold a double quote, so keep only what a DNS name or IPv4 can contain.
    host = new URL(url).hostname.replace(/[^A-Za-z0-9.-]/g, "") || "scan";
  } catch {
    /* keep default */
  }
  return `${APP_SLUG}-${host}`;
}

async function handleReport(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const format = (
    request.nextUrl.searchParams.get("format") || "json"
  ).toLowerCase();
  if (!FORMATS.includes(format as ReportFormat)) {
    return ApiResponse.fail({
      code: "INVALID_REQUEST",
      message: `Unsupported format. Use one of: json, sarif, pdf, md, compliance, csv.`,
      status: 400,
      request,
    });
  }

  const includeSuppressed = flag(request, "includeSuppressed");
  const applyTriage = flag(request, "applyTriage");
  const minConfidence = minConfidenceOf(request);
  if (minConfidence === null) {
    return ApiResponse.fail({
      code: "INVALID_REQUEST",
      message: `minConfidence must be a whole number from 0 to ${MAX_MIN_CONFIDENCE}.`,
      status: 400,
      request,
    });
  }

  // FEATURE_PDF_REPORTS used to gate only the menu item in the browser, so
  // an operator who turned PDF export off still served it to anyone who
  // asked for ?format=pdf directly. Checked here rather than in the switch
  // below so a disabled format costs no scan lookup or report build.
  if (format === "pdf" && !(await getSetting("FEATURE_PDF_REPORTS"))) {
    return ApiResponse.fail({
      code: "FORBIDDEN",
      message: "PDF reports are disabled on this deployment.",
      status: 403,
      request,
    });
  }

  // Auth: Bearer API key (scan:read) first, then session cookie -- mirrors
  // GET /api/v3/history/[id].
  const authenticated = await authenticateHistoryCaller(
    request,
    API_KEY_SCOPES.SCAN_READ,
  );
  if (!authenticated.ok) return authenticated.response;
  const { caller } = authenticated;
  const authedUserId = caller.userId;

  // Compliance-mapped reports are a Team feature from the 4.0 plan-changes
  // date on. Every other format stays on every plan.
  if (
    format === "compliance" &&
    !(await userHasPlanFeature(authedUserId, "compliance_reports"))
  ) {
    return ApiResponse.fail({
      code: "FORBIDDEN",
      message: planFeatureMessage(
        "The compliance-mapped report",
        "compliance_reports",
      ),
      status: 403,
      request,
    });
  }

  if (caller.apiKeyId === null) {
    // abuse: the API-key branch above is metered, the session branch was not.
    // Every format on this route builds its report SYNCHRONOUSLY over the
    // whole findings array (generatePdfReport in particular does nested
    // word-wrap loops per finding, per code example, per line), so a signed-in
    // user could loop the export of their largest scan and pin the single Node
    // process's event loop, stalling every other request and every in-flight
    // scan's progress writes.
    const rl = await checkRateLimit({
      key: `report-export:${authedUserId}`,
      ...RATE_LIMITS.api,
    });
    if (!rl.allowed) {
      return burstLimitedResponse(
        rl,
        `Too many report exports. Try again in ${Math.ceil(rl.retryAfterSeconds / 60)} minute(s).`,
      );
    }
  }

  const { id } = await params;
  const scan = await resolveScanRow(id);
  if (!scan) {
    return scanNotFound(request);
  }

  const isOwner = scan.user_id === authedUserId;
  if (!isOwner) {
    const access = await getScanResourceAccess(authedUserId, scan);
    if (!access.canRead) {
      return scanNotFound(request);
    }
  }

  // A pending, running or failed row is stored with zero findings, so a CI job
  // that polled too early got a green SARIF with nothing in it. After the
  // access check, so a scan the caller cannot read still answers 404.
  if (scan.status != null && scan.status !== "completed") {
    return ApiResponse.fail({
      code: "CONFLICT",
      message: `That scan did not finish (status: ${scan.status}). Export it once it has completed.`,
      status: 409,
      details: { scanStatus: scan.status },
      request,
    });
  }

  // Owner sees their cross-rescan remediation status and their own
  // false-positive verdicts on each finding; a team-read viewer sees the
  // stored findings as-is, since triage is private to the person who did it.
  const owned = isOwner
    ? await attachOwnerFindingState(
        authedUserId,
        scan.url,
        (scan.findings || []) as Vulnerability[],
      )
    : ((scan.findings || []) as Vulnerability[]);

  const triaged = includeSuppressed
    ? owned
    : owned.filter((finding) => !finding.suppressed);
  const findings =
    minConfidence > 0
      ? triaged.filter((finding) => gradeConfidence(finding) >= minConfidence)
      : triaged;
  const excluded =
    minConfidence > 0
      ? { excludedLowConfidence: triaged.length - findings.length }
      : {};

  // Derived from the findings actually in this export rather than read from
  // scan_history.summary. The stored summary is recomputed to exclude false
  // positives (lib/scanner/recompute-scan-score.ts) only for the scan the
  // verdict was filed against, so passing it through alongside an unfiltered
  // list let a Markdown export print "3 critical" over four critical
  // findings, or the reverse. One list, one tally, computed together.
  const summary = {
    ...severityCounts(findings),
    total: findings.length,
  };

  const meta = scan.result_meta || {};
  const result = {
    id: scan.id,
    url: scan.url,
    scannedAt: scan.scanned_at,
    duration: scan.duration,
    summary,
    findings,
    responseHeaders: scan.response_headers || undefined,
    authenticated: scan.authenticated || false,
    ...meta,
    ...excluded,
  } as unknown as ScanResult;

  return completeCall(
    caller,
    renderReport({
      format,
      result,
      base: fileBase(scan.url),
      sarifOptions: { applySuppressions: applyTriage, ...excluded },
    }),
  );
}

function renderReport({
  format,
  result,
  base,
  sarifOptions,
}: {
  format: string;
  result: ScanResult;
  base: string;
  sarifOptions: SarifReportOptions;
}): NextResponse {
  switch (format) {
    case "sarif":
      return new NextResponse(
        JSON.stringify(generateSarifReport(result, sarifOptions), null, 2),
        {
          headers: {
            "Content-Type": "application/sarif+json",
            "Content-Disposition": `attachment; filename="${base}.sarif"`,
          },
        },
      );
    case "csv":
      return new NextResponse(CSV_BOM + generateCsvReport(result), {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="${base}.csv"`,
        },
      });
    case "md":
    case "markdown":
      return new NextResponse(generateMarkdownReport(result), {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${base}.md"`,
        },
      });
    case "compliance":
      return new NextResponse(generateComplianceReport(result), {
        headers: {
          "Content-Type": "text/markdown; charset=utf-8",
          "Content-Disposition": `attachment; filename="${base}-compliance.md"`,
        },
      });
    case "pdf":
      return new NextResponse(Buffer.from(generatePdfReport(result)), {
        headers: {
          "Content-Type": "application/pdf",
          "Content-Disposition": `attachment; filename="${base}.pdf"`,
        },
      });
    default:
      return new NextResponse(JSON.stringify(result, null, 2), {
        headers: {
          "Content-Type": "application/json",
          "Content-Disposition": `attachment; filename="${base}.json"`,
        },
      });
  }
}

export const GET = versioned("history.report", withErrorHandling(handleReport));
