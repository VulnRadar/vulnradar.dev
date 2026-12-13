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
import type { Locale } from "@/lib/i18n/config";
import { getSeverityLabeller, getTranslator } from "@/lib/i18n/translate";

// The key is built from a namespace and a name, so the typed catalog cannot
// check it here; the per-locale render tests fail on any missing one.
type TranslationKey = Parameters<Awaited<ReturnType<typeof getTranslator>>>[0];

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

/** `historyUrl` comes from the sender, which can await serverAppUrl(): the
 *  build-time APP_URL is the upstream origin on a pulled image. `locale` is
 *  the recipient's, and has no default: a caller that forgets to look it up
 *  should not compile. */
export async function bulkScanCompleteEmail(
  outcomes: BulkScanOutcome[],
  historyUrl: string,
  locale: Locale,
) {
  const t = await getTranslator(locale);
  const severityWord = await getSeverityLabeller(locale);
  const k = (key: string, values?: Record<string, string | number>) =>
    t(`emailDigest.bulkScan.${key}` as TranslationKey, values);

  const completed = outcomes.filter((o) => o.status === "completed");
  const notFinished = outcomes.length - completed.length;
  const totals = { critical: 0, high: 0, medium: 0, low: 0, info: 0, total: 0 };
  for (const o of completed) {
    if (!o.summary) continue;
    for (const key of Object.keys(totals) as (keyof typeof totals)[]) {
      totals[key] += o.summary[key];
    }
  }

  const listed = outcomes
    .slice(0, MAX_LISTED)
    .map((o) =>
      o.status !== "completed" || !o.summary
        ? k("lineUnfinished", { url: o.url })
        : k("lineFinished", { url: o.url, count: o.summary.total }),
    );
  const hidden = outcomes.length - listed.length;
  const hiddenLine = hidden > 0 ? k("more", { count: hidden }) : "";
  if (hiddenLine) listed.push(hiddenLine);

  const counts = {
    findings: totals.total,
    urls: completed.length,
    done: completed.length,
    total: outcomes.length,
  };
  const unfinished = notFinished > 0 ? { count: notFinished } : null;

  return {
    template: "bulkScanComplete",
    locale,
    preheader: k("preheader", counts),
    subject: k("subject", counts),
    text: `${k("textSummary", { ...totals, ...counts })}${unfinished ? ` ${k("textUnfinished", unfinished)}` : ""}\n\n${listed.map((l) => `- ${l}`).join("\n")}\n\n${k("textViewReports", { url: historyUrl })}`,
    html: `
      ${emailHeading(k("heading", counts))}
      ${emailLead(`${k("lead", counts)}${unfinished ? ` ${k("leadUnfinished", unfinished)}` : ""}`)}
      ${severityStrip(
        totals,
        k("stripLabel", { findings: totals.total, scans: completed.length }),
        {
          critical: severityWord("critical"),
          high: severityWord("high"),
          medium: severityWord("medium"),
          low: severityWord("low"),
          info: severityWord("info"),
        },
      )}
      ${emailButton(historyUrl, k("button"))}
      ${emailRowList(
        outcomes.slice(0, MAX_LISTED).map((o) => ({
          name: o.url,
          value:
            o.status === "completed" && o.summary
              ? k("rowFindings", { count: o.summary.total })
              : k("rowUnfinished"),
          dim: o.status !== "completed" || !o.summary,
        })),
      )}
      ${hiddenLine ? emailParagraph(hiddenLine) : ""}
    `,
  };
}
