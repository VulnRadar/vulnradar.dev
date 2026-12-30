/** What a scam report is made of. Pure: the dialog imports it too. */

export const REPORT_KINDS = ["scam", "not-scam"] as const;
export type ReportKind = (typeof REPORT_KINDS)[number];

/** The CHECK in lib/database/schema/09-scam-reports.mjs; a test keeps the two
 *  equal. */
export const SCAM_TYPES = [
  "fake-shop",
  "phishing",
  "investment",
  "support",
  "advance-fee",
  "other",
] as const;
export type ScamType = (typeof SCAM_TYPES)[number];

export const MAX_REPORT_NOTE = 500;
export const MAX_REPORT_LINK = 2_000;

/**
 * The part of a link that is reported: no user info, query or fragment, which
 * is where private links keep their tokens. A bare "?" stays at the end when a
 * query was cut, so applying it again gives the same answer.
 */
export function reportableLink(url: URL): string {
  const cut = url.href.split("#", 1)[0]!.includes("?");
  return `${url.origin}${url.pathname}${cut ? "?" : ""}`;
}
