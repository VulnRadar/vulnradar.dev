import type { ScanRecord } from "./history-types";

/**
 * CSV for the rows ticked in select mode. Built in the browser from the rows
 * the list already holds: nothing is requested, so what is exported is exactly
 * what is on screen.
 *
 * A cell that starts with = + - or @ is read as a formula by spreadsheets, and
 * a scanned URL is attacker-chosen text, so those get a leading apostrophe.
 */
const FORMULA_START = /^[=+\-@\t\r]/;

function cell(value: string | number): string {
  const text = String(value);
  const safe = FORMULA_START.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function scansToCsv(scans: ScanRecord[]): string {
  const rows = [
    [
      "url",
      "scanned_at",
      "status",
      "findings",
      "critical",
      "high",
      "medium",
      "low",
      "info",
      "tags",
    ],
    ...scans.map((s) => [
      s.url,
      s.scannedAt,
      s.status ?? "completed",
      s.findingsCount,
      s.summary.critical ?? 0,
      s.summary.high ?? 0,
      s.summary.medium ?? 0,
      s.summary.low ?? 0,
      s.summary.info ?? 0,
      (s.tags ?? []).map((t) => t.tag).join(" "),
    ]),
  ];
  return rows.map((row) => row.map(cell).join(",")).join("\r\n");
}
