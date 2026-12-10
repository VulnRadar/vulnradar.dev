/**
 * The one email a bulk batch sends when it finishes, in place of the
 * scan-complete email each of its URLs used to send (a 50-URL batch was 50
 * messages for one click). The critical/high alert stays per URL and is not
 * built here.
 *
 * Its own file because lib/email/email.ts is every other template's home and
 * this one only exists for lib/scanner/execute-bulk-scan.ts.
 */

import {
  emailButton,
  emailHeading,
  emailLead,
  emailParagraph,
  emailRowList,
  severityStrip,
} from "@/lib/email/layout";
import { pluralize } from "@/lib/ui/plural";

/** One URL's outcome, as read back off its scan_history row. */
export interface BulkScanOutcome {
  scanId: number;
  url: string;
  status: "completed" | "failed" | "pending" | "running";
  /** Null unless the scan completed. */
  summary: {
    critical: number;
    high: number;
    medium: number;
    low: number;
    info: number;
    total: number;
  } | null;
}

/** Rows listed in the body. A 1000-URL batch must not become a 1000-line email. */
const MAX_LISTED = 25;

function lineFor(o: BulkScanOutcome): string {
  if (o.status !== "completed" || !o.summary) {
    return `${o.url} (did not finish)`;
  }
  return `${o.url} (${pluralize(o.summary.total, "finding")})`;
}

/** `historyUrl` comes from the sender, which can await serverAppUrl(): the
 *  build-time APP_URL is the upstream origin on a pulled image. */
export function bulkScanCompleteEmail(
  outcomes: BulkScanOutcome[],
  historyUrl: string,
) {
  const completed = outcomes.filter((o) => o.status === "completed");
  const notFinished = outcomes.length - completed.length;
  const totals = { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 };
  for (const o of completed) {
    if (!o.summary) continue;
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
      totals[key] += o.summary[key];
    }
  }

  const listed = outcomes.slice(0, MAX_LISTED).map(lineFor);
  const hidden = outcomes.length - listed.length;
  const hiddenLine = hidden > 0 ? `and ${pluralize(hidden, "more URL")}` : "";
  if (hiddenLine) listed.push(hiddenLine);

  const viewLink = historyUrl;
  const scanned = `${completed.length} of ${pluralize(outcomes.length, "URL")}`;
  const findingCount = pluralize(totals.total, "finding");
  const preheader = `${findingCount} across ${scanned} scanned.`;

  return {
    template: "bulkScanComplete",
    preheader,
    subject: `Bulk scan complete: ${findingCount} across ${pluralize(completed.length, "URL")}`,
    text: `Your bulk scan finished. ${scanned} scanned, ${findingCount} in total (${totals.critical} critical, ${totals.high} high, ${totals.medium} medium, ${totals.low} low, ${totals.info} info).${notFinished > 0 ? ` ${pluralize(notFinished, "URL")} did not finish.` : ""}\n\n${listed.map((l) => `- ${l}`).join("\n")}\n\nView the full reports: ${viewLink}`,
    html: `
      ${emailHeading(`Bulk scan finished: ${findingCount} across ${pluralize(completed.length, "URL")}`)}
      ${emailLead(`${scanned} scanned.${notFinished > 0 ? ` ${pluralize(notFinished, "URL")} did not finish, so ${notFinished === 1 ? "it is" : "they are"} not in the numbers below.` : ""}`)}
      ${severityStrip(totals, `${findingCount} across ${pluralize(completed.length, "scan")}`)}
      ${emailButton(viewLink, "Open the reports")}
      ${emailRowList(
        outcomes.slice(0, MAX_LISTED).map((o) => ({
          name: o.url,
          value:
            o.status === "completed" && o.summary
              ? pluralize(o.summary.total, "finding")
              : "Did not finish",
          dim: o.status !== "completed" || !o.summary,
        })),
      )}
      ${hiddenLine ? emailParagraph(hiddenLine) : ""}
    `,
  };
}
