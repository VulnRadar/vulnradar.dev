import type { NextRequest } from "next/server";
import { withErrorHandling } from "@/lib/api/api-utils";
import { generateMarkdownReport } from "@/lib/reports/markdown-report";
import { loadSharedScan } from "@/lib/shared/load-shared-scan";
import { markdownNotFound, markdownResponse } from "@/lib/seo/markdown-twin";

// Served at /shared/<token>.md, rewritten here by middleware.ts. The report
// comes from loadSharedScan, the same function the share page's own data
// route calls, so a revoked, expired, unknown or unfinished link is a 404
// here exactly when it is there. noindex like the page, and never cached:
// revoking a link has to take effect on the next request.
export const dynamic = "force-dynamic";

const HEADERS = { "X-Robots-Tag": "noindex, nofollow" };

export const GET = withErrorHandling(
  async (
    _request: NextRequest,
    { params }: { params: Promise<{ token: string }> },
  ) => {
    const { token } = await params;
    const report = await loadSharedScan(token);
    if (!report) return markdownNotFound(HEADERS);

    // The report generator prints the owner's triage when a finding carries
    // it. A share never shows that, so it is dropped even if a stored finding
    // has it.
    const findings = report.findings.map((finding) => ({
      ...finding,
      remediation: undefined,
      suppressed: undefined,
    }));
    const { dangerScore } = report as { dangerScore?: unknown };
    const { limited } = report;
    const markdown = generateMarkdownReport({
      url: report.url,
      scannedAt: report.scannedAt,
      duration: report.duration,
      summary: report.summary,
      findings,
      ...(typeof dangerScore === "number" ? { dangerScore } : {}),
      ...(limited ? { limited } : {}),
    });
    return markdownResponse(markdown, "private, no-store", HEADERS);
  },
);
